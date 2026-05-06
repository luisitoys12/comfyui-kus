/**
 * KUS ComfyUI MCP Server
 * Expone herramientas de generación de imágenes vía protocolo MCP/SSE
 * para Claude Code, Cursor, Windsurf y n8n
 */

const express = require('express');
const http    = require('http');
const { EventEmitter } = require('events');

const PORT       = parseInt(process.env.PORT       || '8080');
const MCP_TOKEN  = process.env.MCP_AUTH_TOKEN      || '';
const COMFY_URL  = process.env.COMFY_URL           || 'http://localhost:8188';

if (!MCP_TOKEN) {
  console.error('ERROR: MCP_AUTH_TOKEN no configurado');
  process.exit(1);
}

const app = express();
app.use(express.json({ limit: '10mb' }));

// ─── Auth middleware ─────────────────────────────────────────────────────────
function auth(req, res, next) {
  const token =
    (req.headers['authorization'] || '').replace(/^Bearer\s+/i, '').trim() ||
    new URL(req.url, 'http://x').searchParams.get('token') || '';
  if (token === MCP_TOKEN) return next();
  res.status(401).json({ error: 'Unauthorized' });
}

// ─── Herramientas MCP disponibles ────────────────────────────────────────────
const TOOLS = [
  {
    name: 'generate_image',
    description: 'Genera una imagen con ComfyUI usando Stable Diffusion. Devuelve la imagen en base64.',
    inputSchema: {
      type: 'object',
      required: ['prompt'],
      properties: {
        prompt:          { type: 'string',  description: 'Descripción de la imagen a generar (en inglés para mejores resultados)' },
        negative_prompt: { type: 'string',  description: 'Lo que NO debe aparecer en la imagen', default: 'blurry, bad quality, ugly, watermark' },
        width:           { type: 'integer', description: 'Ancho en píxeles', default: 512,  minimum: 256, maximum: 1024 },
        height:          { type: 'integer', description: 'Alto en píxeles',  default: 512,  minimum: 256, maximum: 1024 },
        steps:           { type: 'integer', description: 'Pasos de difusión (más = más calidad, más lento)', default: 20, minimum: 10, maximum: 50 },
        cfg_scale:       { type: 'number',  description: 'Escala CFG (7 recomendado)', default: 7 },
        seed:            { type: 'integer', description: 'Semilla para reproducibilidad (-1 = aleatoria)', default: -1 },
      },
    },
  },
  {
    name: 'get_comfyui_status',
    description: 'Verifica el estado de ComfyUI, modelos disponibles y uso de GPU.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'list_models',
    description: 'Lista los modelos de checkpoint disponibles en ComfyUI.',
    inputSchema: { type: 'object', properties: {} },
  },
];

// ─── Helpers para ComfyUI API ─────────────────────────────────────────────────
async function comfyFetch(path, options = {}) {
  const fetch = (await import('node-fetch')).default;
  const res = await fetch(`${COMFY_URL}${path}`, options);
  if (!res.ok) throw new Error(`ComfyUI ${path} -> ${res.status}`);
  return res;
}

function buildWorkflow(params) {
  const seed = params.seed === -1 ? Math.floor(Math.random() * 2**32) : params.seed;
  return {
    '3': {
      class_type: 'KSampler',
      inputs: {
        seed, steps: params.steps || 20, cfg: params.cfg_scale || 7,
        sampler_name: 'euler', scheduler: 'normal',
        denoise: 1, model: ['4', 0], positive: ['6', 0], negative: ['7', 0], latent_image: ['5', 0],
      },
    },
    '4': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'dreamshaper_8.safetensors' } },
    '5': { class_type: 'EmptyLatentImage', inputs: { width: params.width || 512, height: params.height || 512, batch_size: 1 } },
    '6': { class_type: 'CLIPTextEncode', inputs: { text: params.prompt, clip: ['4', 1] } },
    '7': { class_type: 'CLIPTextEncode', inputs: { text: params.negative_prompt || 'blurry, bad quality, ugly', clip: ['4', 1] } },
    '8': { class_type: 'VAEDecode', inputs: { samples: ['3', 0], vae: ['4', 2] } },
    '9': { class_type: 'SaveImage', inputs: { images: ['8', 0], filename_prefix: 'kus_' } },
  };
}

async function generateImage(params) {
  const fetch = (await import('node-fetch')).default;
  const clientId = `kus_${Date.now()}`;

  // Encolar prompt
  const queueRes = await fetch(`${COMFY_URL}/prompt`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: buildWorkflow(params), client_id: clientId }),
  });
  if (!queueRes.ok) throw new Error(`Error al encolar: ${queueRes.status}`);
  const { prompt_id } = await queueRes.json();

  // Esperar resultado (polling hasta 120s)
  for (let i = 0; i < 120; i++) {
    await new Promise(r => setTimeout(r, 1000));
    const histRes = await fetch(`${COMFY_URL}/history/${prompt_id}`);
    const history = await histRes.json();
    if (history[prompt_id]?.outputs) {
      const outputs = history[prompt_id].outputs;
      const images  = Object.values(outputs).flatMap(o => o.images || []);
      if (images.length > 0) {
        const img = images[0];
        const imgRes = await fetch(`${COMFY_URL}/view?filename=${img.filename}&type=${img.type}&subfolder=${img.subfolder || ''}`);
        const buffer = await imgRes.buffer();
        return buffer.toString('base64');
      }
    }
  }
  throw new Error('Timeout: la imagen tardó más de 120s');
}

async function callTool(name, args) {
  if (name === 'generate_image') {
    const b64 = await generateImage(args);
    return {
      content: [
        { type: 'text', text: `✅ Imagen generada exitosamente\nPrompt: ${args.prompt}\nDimensiones: ${args.width||512}x${args.height||512}px` },
        { type: 'image', data: b64, mimeType: 'image/png' },
      ],
    };
  }

  if (name === 'get_comfyui_status') {
    const sysRes  = await comfyFetch('/system_stats');
    const stats   = await sysRes.json();
    const queueRes = await comfyFetch('/queue');
    const queue   = await queueRes.json();
    return {
      content: [{ type: 'text', text:
        `ComfyUI Status: ONLINE\n` +
        `GPU: ${stats.system?.gpus?.[0]?.name || 'N/A'}\n` +
        `VRAM total: ${Math.round((stats.system?.gpus?.[0]?.total_vram || 0)/1024)}GB\n` +
        `VRAM libre: ${Math.round((stats.system?.gpus?.[0]?.free_vram  || 0)/1024)}GB\n` +
        `Cola pendiente: ${queue.queue_pending?.length || 0} jobs\n` +
        `Cola corriendo: ${queue.queue_running?.length || 0} jobs`
      }],
    };
  }

  if (name === 'list_models') {
    const res    = await comfyFetch('/object_info/CheckpointLoaderSimple');
    const info   = await res.json();
    const models = info?.CheckpointLoaderSimple?.input?.required?.ckpt_name?.[0] || [];
    return {
      content: [{ type: 'text', text: `Modelos disponibles:\n${models.map(m => `  - ${m}`).join('\n')}` }],
    };
  }

  throw new Error(`Tool desconocida: ${name}`);
}

// ─── SSE Sessions ─────────────────────────────────────────────────────────────
const sessions = new Map();

app.get('/sse', auth, (req, res) => {
  const sessionId = `session_${Date.now()}_${Math.random().toString(36).slice(2)}`;
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  const session = { res, id: sessionId };
  sessions.set(sessionId, session);

  res.write(`event: endpoint\ndata: /message?sessionId=${sessionId}\n\n`);

  const keepalive = setInterval(() => res.write(': ping\n\n'), 15000);

  req.on('close', () => {
    clearInterval(keepalive);
    sessions.delete(sessionId);
  });
});

// ─── MCP Message Handler ──────────────────────────────────────────────────────
app.post('/message', auth, async (req, res) => {
  const { sessionId } = req.query;
  const session = sessions.get(sessionId);
  const msg = req.body;

  const respond = (result) => {
    const payload = JSON.stringify({ jsonrpc: '2.0', id: msg.id, result });
    if (session) session.res.write(`event: message\ndata: ${payload}\n\n`);
    res.json({ ok: true });
  };

  const error = (code, message) => {
    const payload = JSON.stringify({ jsonrpc: '2.0', id: msg.id, error: { code, message } });
    if (session) session.res.write(`event: message\ndata: ${payload}\n\n`);
    res.json({ ok: true });
  };

  try {
    if (msg.method === 'initialize') {
      return respond({
        protocolVersion: '2024-11-05',
        serverInfo: { name: 'kus-comfyui', version: '1.0.0' },
        capabilities: { tools: {} },
      });
    }
    if (msg.method === 'tools/list') {
      return respond({ tools: TOOLS });
    }
    if (msg.method === 'tools/call') {
      const result = await callTool(msg.params.name, msg.params.arguments || {});
      return respond(result);
    }
    if (msg.method === 'notifications/initialized') {
      return res.json({ ok: true });
    }
    return error(-32601, `Method not found: ${msg.method}`);
  } catch (e) {
    console.error('[mcp]', e.message);
    return error(-32603, e.message);
  }
});

// ─── REST endpoints ───────────────────────────────────────────────────────────
app.get('/', (_req, res) => res.send(
  'KUS ComfyUI MCP Server - ONLINE\n' +
  '================================\n' +
  'Herramientas: generate_image, get_comfyui_status, list_models\n' +
  'SSE: /sse?token=TOKEN\n' +
  'ComfyUI UI: puerto 8188 (interno)\n'
));

app.get('/health', (_req, res) => res.json({ status: 'ok', comfyui: COMFY_URL }));

app.listen(PORT, '0.0.0.0', () => {
  console.log(`KUS ComfyUI MCP en 0.0.0.0:${PORT}`);
  console.log(`ComfyUI backend: ${COMFY_URL}`);
});

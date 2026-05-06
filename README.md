# 🎨 KUS ComfyUI Cloud

> ComfyUI en la nube con GPU A100 en Fly.io + MCP server de generación de imágenes.
> Para los desarrolladores de **Cush Media** — genera imágenes desde Claude, Cursor o n8n.

## Deploy (primera vez)

```bash
git clone https://github.com/luisitoys12/comfyui-kus.git
cd comfyui-kus

# Crear app con GPU
fly launch --name comfyui-kus --no-deploy

# Crear volumen persistente para modelos (40GB)
fly volumes create comfyui_models --size 40 --region dfw --app comfyui-kus

# Configurar token
fly secrets set MCP_AUTH_TOKEN=tu_token_secreto --app comfyui-kus

# Desplegar
fly deploy --app comfyui-kus
```

## Herramientas MCP disponibles

| Tool | Descripción |
|---|---|
| `generate_image` | Genera imagen con Stable Diffusion (DreamShaper 8) |
| `get_comfyui_status` | Estado del servidor, GPU y VRAM disponible |
| `list_models` | Lista modelos de checkpoint instalados |

## Configurar en Claude Code

```json
{
  "mcpServers": {
    "kus-comfyui": {
      "url": "https://comfyui-kus.fly.dev/sse?token=TU_TOKEN",
      "transport": "sse"
    }
  }
}
```

## Agregar más modelos

```bash
# SSH al servidor
fly ssh console --app comfyui-kus

# Descargar modelo (los modelos se guardan en volumen persistente)
wget -O /app/ComfyUI/models/checkpoints/nombre_modelo.safetensors \
  URL_DEL_MODELO_EN_CIVITAI_O_HUGGINGFACE
```

## Costo estimado

| Recurso | Costo |
|---|---|
| A100-40GB GPU | ~$2.50/hr |
| Volumen 40GB | ~$0.15/GB/mes = $6/mes |
| Transferencia | ~$0.02/GB |

> 💡 Para reducir costos: `fly machine stop comfyui-kus` cuando no se use.

## Arquitectura

```
Cliente MCP (Claude/Cursor/n8n)
    |
    | HTTPS + Bearer Token
    v
KUS MCP Server (:8080)
    |
    | HTTP interno
    v
ComfyUI (:8188)  <-->  GPU A100 40GB
    |
    v
Modelos (Volumen /app/ComfyUI/models 40GB)
```

---
Hecho con ❤️ por **Cush Media** — Irapuato, Guanajuato 🇲🇽

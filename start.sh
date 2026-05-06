#!/bin/bash
set -e

echo "=== KUS ComfyUI Cloud iniciando ==="

# Descargar modelo base si no existe
MODEL_DIR="/app/ComfyUI/models/checkpoints"
mkdir -p "$MODEL_DIR"

if [ ! -f "$MODEL_DIR/dreamshaper_8.safetensors" ]; then
  echo "Descargando modelo DreamShaper 8..."
  wget -q -O "$MODEL_DIR/dreamshaper_8.safetensors" \
    "https://huggingface.co/Lykon/dreamshaper-8/resolve/main/DreamShaper_8_pruned.safetensors" &
  WGET_PID=$!
fi

# Arrancar ComfyUI en background
echo "Iniciando ComfyUI en puerto 8188..."
cd /app/ComfyUI
python3 main.py \
  --listen 0.0.0.0 \
  --port 8188 \
  --enable-cors-header \
  --dont-print-server \
  --cuda-device 0 &
COMFYUI_PID=$!

# Esperar a que ComfyUI arranque
echo "Esperando a ComfyUI..."
for i in $(seq 1 60); do
  if curl -s http://localhost:8188/ > /dev/null 2>&1; then
    echo "ComfyUI listo!"
    break
  fi
  sleep 3
done

# Esperar descarga del modelo si estaba en proceso
if [ ! -z "$WGET_PID" ]; then
  echo "Esperando descarga del modelo..."
  wait $WGET_PID || echo "Descarga completada o ya existia"
fi

# Arrancar MCP server
echo "Iniciando MCP server en puerto 8080..."
cd /app/mcp
node mcp-server.js

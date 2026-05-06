# ComfyUI KUS - CUDA 12.1 + Python 3.11
FROM nvidia/cuda:12.1.1-cudnn8-runtime-ubuntu22.04

ENV DEBIAN_FRONTEND=noninteractive
ENV PYTHONUNBUFFERED=1
ENV COMFYUI_PATH=/app/ComfyUI
ENV MODELS_PATH=/app/ComfyUI/models

# Dependencias del sistema
RUN apt-get update && apt-get install -y \
    python3.11 python3.11-venv python3-pip \
    git wget curl ffmpeg libgl1 libglib2.0-0 \
    nodejs npm \
    && rm -rf /var/lib/apt/lists/*

RUN ln -sf /usr/bin/python3.11 /usr/bin/python3
RUN ln -sf /usr/bin/python3 /usr/bin/python

WORKDIR /app

# Clonar ComfyUI
RUN git clone https://github.com/comfyanonymous/ComfyUI.git

# Instalar PyTorch con CUDA 12.1
RUN pip3 install --no-cache-dir \
    torch torchvision torchaudio \
    --index-url https://download.pytorch.org/whl/cu121

# Instalar dependencias de ComfyUI
RUN pip3 install --no-cache-dir -r ComfyUI/requirements.txt

# Instalar nodos personalizados utiles
RUN cd ComfyUI/custom_nodes && \
    git clone https://github.com/ltdrdata/ComfyUI-Manager.git && \
    git clone https://github.com/Kosinkadink/ComfyUI-VideoHelperSuite.git && \
    git clone https://github.com/cubiq/ComfyUI_IPAdapter_plus.git

# Instalar dependencias de custom nodes
RUN pip3 install --no-cache-dir \
    aiohttp \
    accelerate \
    transformers \
    diffusers \
    safetensors \
    omegaconf \
    einops \
    kornia

# MCP server de generación de imágenes
WORKDIR /app/mcp
RUN npm init -y && npm install express node-fetch form-data

COPY mcp-server.js .
COPY start.sh /app/start.sh
RUN chmod +x /app/start.sh

EXPOSE 8080 8188

HEALTHCHECK --interval=60s --timeout=15s --start-period=120s --retries=3 \
    CMD curl -f http://localhost:8080/health || exit 1

CMD ["/app/start.sh"]

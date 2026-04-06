#!/bin/bash
# ─── Looki Intelligence Wall — Alibaba Cloud (阿里云) 部署脚本 ───
#
# 前提条件:
# 1. 安装 Docker
# 2. 安装阿里云 CLI (aliyun) 或配置 ACR 镜像仓库
# 3. 已创建 ECS 实例 或 ACK (K8s) 集群 或 函数计算 FC 实例
#
# 使用方式:
#   chmod +x deploy/aliyun-deploy.sh
#   ./deploy/aliyun-deploy.sh
#
# 环境变量 (在阿里云控制台或 .env 中配置):
#   DATA_MODE=real
#   FETCH_INTERVAL_MIN=120
#   DASHSCOPE_API_KEY=sk-xxx
#   QWEN_MODEL=qwen-turbo
#   YOUTUBE_API_KEY=AIza...
#   DISCORD_BOT_TOKEN=xxx
#   DISCORD_CHANNELS=xxx
#   AMAZON_ASINS=B0xxx
#   JD_PRODUCT_IDS=100xxx
#   TMALL_PRODUCT_IDS=xxx
#   XHS_ENABLED=true

set -e

# ─── Config ───
IMAGE_NAME="looki-wall"
IMAGE_TAG="latest"
REGISTRY="${ACR_REGISTRY:-registry.cn-shanghai.aliyuncs.com}"
NAMESPACE="${ACR_NAMESPACE:-looki}"
FULL_IMAGE="${REGISTRY}/${NAMESPACE}/${IMAGE_NAME}:${IMAGE_TAG}"

echo "=== Building Docker image ==="
docker build -t ${IMAGE_NAME}:${IMAGE_TAG} .

echo "=== Tagging for ACR ==="
docker tag ${IMAGE_NAME}:${IMAGE_TAG} ${FULL_IMAGE}

echo "=== Pushing to Alibaba Cloud Container Registry ==="
echo "Make sure you have logged in: docker login ${REGISTRY}"
docker push ${FULL_IMAGE}

echo ""
echo "=== 部署完成 ==="
echo "镜像: ${FULL_IMAGE}"
echo ""
echo "下一步:"
echo "  1. 在 ECS 上运行:"
echo "     docker run -d --name looki-wall \\"
echo "       -p 3000:3000 \\"
echo "       -e DATA_MODE=real \\"
echo "       -e FETCH_INTERVAL_MIN=120 \\"
echo "       -e DASHSCOPE_API_KEY=\$DASHSCOPE_API_KEY \\"
echo "       -v /data/looki-cache:/app/data/cache \\"
echo "       ${FULL_IMAGE}"
echo ""
echo "  2. 或在 ACK 中使用 deploy/k8s-deployment.yaml"
echo ""
echo "  3. 配置 Nginx 反向代理 + HTTPS (可选)"

# DICOM Node Health Monitor Docker Image
FROM node:20-alpine

# 设置工作目录
WORKDIR /app

# 复制 package 文件
COPY package*.json ./

# 安装依赖
RUN npm ci --only=production

# 复制源代码（仅用于构建，生产环境使用编译后的代码）
COPY dist ./dist
COPY config ./config

# 创建必要的目录
RUN mkdir -p /app/data /app/logs

# 暴露端口
EXPOSE 8080

# 健康检查
HEALTHCHECK --interval=30s --timeout=10s --start-period=5s --retries=3 \
  CMD node dist/index.js --health-check || exit 1

# 默认命令：运行监控
CMD ["node", "dist/index.js", "--daemon", "--config", "config/nodes.json"]
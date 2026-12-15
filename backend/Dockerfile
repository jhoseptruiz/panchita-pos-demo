# backend/Dockerfile
FROM node:20-alpine

WORKDIR /usr/src/app

# 1. Herramientas del sistema (cambia muy poco — se cachea)
RUN apk add --no-cache cups-client && npm install pm2 -g

# 2. Dependencias (se cachea mientras package*.json no cambie)
COPY package*.json ./
RUN npm install --production

# 3. Código fuente (cambia frecuentemente — última capa)
COPY . .

EXPOSE 3001
CMD ["pm2-runtime", "src/server.js"]
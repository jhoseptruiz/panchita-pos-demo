# pos-frontend/Dockerfile

# ---- Etapa 1: Build ----
FROM node:20-alpine AS builder

WORKDIR /app

# Copiar archivos de dependencias e instalar
COPY package.json package-lock.json ./
RUN npm install

# Copiar código fuente y construir
COPY . .

# La URL del backend TPV — por defecto apunta al backend en la red local
ARG VITE_API_BASE_URL=http://localhost:3001/api
ENV VITE_API_BASE_URL=$VITE_API_BASE_URL

RUN npm run build

# ---- Etapa 2: Serve con Nginx ----
FROM nginx:stable-alpine

COPY --from=builder /app/dist /usr/share/nginx/html

# Configuración SPA para React Router
RUN echo 'server { \
    listen 80; \
    location / { \
        root /usr/share/nginx/html; \
        index index.html; \
        try_files $uri $uri/ /index.html; \
    } \
}' > /etc/nginx/conf.d/default.conf

EXPOSE 80
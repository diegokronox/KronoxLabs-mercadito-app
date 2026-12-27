FROM node:20-alpine AS builder

WORKDIR /app

COPY package*.json ./
RUN npm install

COPY . .

ARG VITE_URL_BASE
ARG VITE_SUFIJO_FLUJO
ARG VITE_HEADER_NOMBRE
ARG VITE_HEADER_VALOR
ENV VITE_URL_BASE=$VITE_URL_BASE \
    VITE_SUFIJO_FLUJO=$VITE_SUFIJO_FLUJO \
    VITE_HEADER_NOMBRE=$VITE_HEADER_NOMBRE \
    VITE_HEADER_VALOR=$VITE_HEADER_VALOR

RUN npm run build

FROM nginx:alpine

COPY --from=builder /app/dist /usr/share/nginx/html

COPY nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]

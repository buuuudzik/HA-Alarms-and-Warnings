FROM node:24-alpine
WORKDIR /app
COPY *.mjs ./
COPY web ./web
COPY custom_components ./custom_components
CMD ["node", "server.mjs"]

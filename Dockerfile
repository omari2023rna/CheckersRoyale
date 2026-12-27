FROM node:22-slim
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev
COPY server.js ./
COPY server ./server
COPY shared ./shared
COPY public ./public
ENV NODE_ENV=production
ENV PORT=3000
ENV DB_PATH=/app/data/checkers_royale.sqlite
VOLUME ["/app/data"]
EXPOSE 3000
CMD ["node", "server.js"]

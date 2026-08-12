FROM node:22-alpine

WORKDIR /app

# Avval faqat manifest — Docker layer keshi buzilmasin.
COPY package*.json ./
RUN npm install --omit=dev && npm cache clean --force

COPY . .

ENV NODE_ENV=production
EXPOSE 8080

CMD ["node", "src/index.js"]

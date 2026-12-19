FROM node:20-slim

RUN apt-get update && apt-get install -y \
    curl \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package*.json ./
RUN npm install

COPY . .

RUN mkdir -p src/features/certificate/template/fonts \
    && curl -fsSL --retry 3 https://raw.githubusercontent.com/google/fonts/main/ofl/cinzel/static/Cinzel-Medium.ttf -o src/features/certificate/template/fonts/Cinzel-Medium.ttf \
    && curl -fsSL --retry 3 https://raw.githubusercontent.com/google/fonts/main/ofl/cinzel/static/Cinzel-SemiBold.ttf -o src/features/certificate/template/fonts/Cinzel-SemiBold.ttf \
    && curl -fsSL --retry 3 https://raw.githubusercontent.com/google/fonts/main/ofl/cinzel/static/Cinzel-Bold.ttf -o src/features/certificate/template/fonts/Cinzel-Bold.ttf

EXPOSE 8000
CMD ["npm", "start"]

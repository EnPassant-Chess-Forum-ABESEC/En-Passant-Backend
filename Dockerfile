FROM node:20-slim

RUN apt-get update && apt-get install -y \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package*.json ./
RUN npm install

COPY . .

RUN node -e ' \
  const fs = require("fs"); \
  const dir = "src/features/certificate/template/fonts"; \
  fs.mkdirSync(dir, { recursive: true }); \
  (async () => { \
    for (const [w, name] of [["500", "Cinzel-Medium.ttf"], ["600", "Cinzel-SemiBold.ttf"], ["700", "Cinzel-Bold.ttf"]]) { \
      const cssRes = await fetch(`https://fonts.googleapis.com/css2?family=Cinzel:wght@${w}`, { headers: { "User-Agent": "curl/8.5.0" } }); \
      if (!cssRes.ok) throw new Error(`CSS fetch failed (${cssRes.status}) for ${w}`); \
      const css = await cssRes.text(); \
      const urls = [...css.matchAll(/url\((https:\/\/fonts\.gstatic\.com\/[^)"]+)\)/g)].map((m) => m[1]); \
      const fontUrl = urls.at(-1); \
      if (!fontUrl) throw new Error(`Font URL missing for weight ${w}`); \
      const fontRes = await fetch(fontUrl); \
      if (!fontRes.ok) throw new Error(`Font fetch failed (${fontRes.status}) for ${w}`); \
      fs.writeFileSync(`${dir}/${name}`, Buffer.from(await fontRes.arrayBuffer())); \
    } \
  })().catch((err) => { console.error(err); process.exit(1); }); \
'

EXPOSE 8000
CMD ["npm", "start"]

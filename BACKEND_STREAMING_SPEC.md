BACKEND_STREAMING_SPEC.md# Documentação Oficial de Integração - Backend de Streaming (FilmBR / Flixfy / Games)

Esta documentação detalha a arquitetura, criptografia, endpoints e regras de reprodução para o ecossistema de streaming unificado entre o app Android (**Sonfy / Flixfy**) e a plataforma web (**Games**).

---

## 1. Visão Geral da Arquitetura

O sistema opera com uma arquitetura híbrida de alto desempenho:

1. **API Central FilmBR (`https://filmbr.i2s1n.com`)**: Fornece os feeds de canais, buscas de títulos, detalhes de episódios e streams HLS (`.m3u8`).
2. **Proxy Reverso Local (Vite Dev Server)**: Redireciona chamadas do navegador (`/api/filmbr/*`) para a API oficial, eliminando restrições de CORS e injetando cabeçalhos de dispositivo Android.
3. **Rede de Distribuição de Capas (CDNs 9ljp)**: Servidores de cache de posters e banners (`79b2d.9ljp.com`, `79c08.9ljp.com`, `79c02.9ljp.com`).
4. **Neon Serverless PostgreSQL (`neondb`)**: Tabela `play_streaming_catalog` com cache permanente de 240+ títulos e tabela `streaming_watch_progress` para progresso sincronizado.

```
[ Frontend Web / Mobile ]
         │
         ├───> [ Vite Proxy /api/filmbr ] ───> [ API FilmBR i2s1n.com ] ───> Streams (.m3u8)
         │                                               │
         ├───> [ CDNs de Imagem: 79b2d.9ljp.com ] <──────┘ (Metadados e Capas)
         │
         └───> [ Neon PostgreSQL ] ───> play_streaming_catalog (Cache & Sincronização)
```

---

## 2. Chaves Criptográficas e Assinaturas

| Parâmetro             | Algoritmo   | Valor / Especificação            | Finalidade                                                                           |
| :-------------------- | :---------- | :------------------------------- | :----------------------------------------------------------------------------------- |
| **SECRET_SIGN_KEY**   | MD5         | `47Q8tBqO4YqrMHf4`               | Assinatura enviada no header `sign`: `MD5(KEY + device_id + cur_time).toUpperCase()` |
| **AES Payload Key**   | AES-128-CBC | `0123456789123456`               | Chave de descriptografia dos payloads retornados pela FilmBR                         |
| **AES Payload IV**    | AES-128-CBC | `2015030120123456`               | Vetor de inicialização (IV) para decodificação CBC com PKCS7 Padding                 |
| **Stream Engine Key** | AES-256-GCM | `7f3e9c2a8b5d1f4e...` (32 bytes) | Chave do motor Vidrock para URLs criptografadas em base64                            |

---

## 3. Especificação dos Endpoints

### 3.1. Inicialização de Sessão

- **Endpoint**: `POST /api/public/init`
- **Headers**:
  ```http
  Content-Type: application/x-www-form-urlencoded
  app_id: filmbr
  package_name: com.starshort.minishort
  version: 40000
  sys_platform: 2
  device_id: 3f9a72b85e2ba4740a36bdd234b08a20
  cur_time: 1718900000000
  sign: 9A8B7C...
  ```
- **Body**: `is_install=0`
- **Resposta**: Retorna string cifrada em AES-128. Após descriptografar:
  ```json
  {
    "code": 10000,
    "message": "Sucesso",
    "result": {
      "user_info": {
        "user_id": 242877047,
        "token": "gAAAAABrAkVTCIwif4sq4qiOCoY7..."
      }
    }
  }
  ```

---

### 3.2. Feed Inicial e Catálogo por Canal

- **Endpoint**: `POST /api/channel/get_info`
- **Body**:
  - `channel_id=193&pn=1` (Home / Destaques / Lançamentos)
  - `channel_id=190&pn=1` (Filmes)
  - `channel_id=192&pn=1` (Séries)
  - `channel_id=191&pn=1` (Animes)
  - `channel_id=212&pn=1` (Novelas)
  - `channel_id=281&pn=1` (Dramas)
  - `channel_id=291&pn=1` (Documentários)
- **Resposta (decodificada)**:
  Contém módulos de layout (`module_name: "banner"`, `module_name: "Lançamentos"`) e uma coleção de `block_list` com o objeto `vod_info`:
  ```json
  {
    "id": 1644785443,
    "vod_name": "Arcanjo Renegado - Temporada 5",
    "vod_year": "2026",
    "vod_douban_score": "7.8",
    "vod_pic": "https://79c08.9ljp.com/img/vod_pic/20261113/3b7a736cae6a.JPG",
    "vod_total": 5,
    "vod_content": "Sinopse completa em português..."
  }
  ```

---

### 3.3. Pesquisa de Títulos

- **Endpoint**: `POST /api/search/result`
- **Body**: `keyword=Deadpool&kw=Deadpool&pn=1&token=<token_sessao>`
- **Resposta**: Lista com títulos correspondentes, notas, anos e imagens de capa.

---

### 3.4. Detalhes do VOD, Episódios e Streams

- **Endpoint**: `POST /api/vod/info_new`
- **Body**:
  ```http
  vod_id=1644785443&id=1644785443&audio_type=0&cur_time=1718900000000
  ```
  _(Opções de `audio_type`: `0` = Automático/Padrão, `1` = Dublado, `2` = Legendado)_
- **Resposta (decodificada)**:
  ```json
  {
    "vod_name": "Arcanjo Renegado - Temporada 5",
    "vod_content": "Sinopse oficial...",
    "audio_type_option": [
      { "type": 1, "type_name": "Dublado" },
      { "type": 2, "type_name": "Legendado" }
    ],
    "series_info": [
      { "season": 1, "series": "Temporada 1", "vod_id": "1644785443" }
    ],
    "vod_collection": [
      {
        "id": "1",
        "episodeNum": 1,
        "title": "Episódio 1",
        "orginal_url": "https://stream.filmbr.../index.m3u8",
        "vod_url": "https://...",
        "down_url": "https://...",
        "is_p2p": 0
      }
    ]
  }
  ```

---

## 4. Regras de Resolução de URLs de Imagens (Capas e Banners)

1. Se a imagem começar com `http://` ou `https://`, preserva-se o endereço completo (os subdomínios `79b2d`, `79c08`, `79c09`, `79c02` são todos válidos e ativos).
2. Se a imagem vier como caminho relativo (ex: `img/vod_pic/...` ou `static/upload/...`), o prefixo oficial `https://79b2d.9ljp.com/` é automaticamente adicionado.

---

## 5. Resolução e Reprodução do Player de Vídeo

A lógica de escolha da URL de reprodução segue a ordem de prioridade oficial:

1. **`orginal_url`**: Link principal direto em HLS (`.m3u8`). É transmitido via HTTPS padrão e reproduzido instantaneamente pelo `Hls.js` em qualquer navegador sem necessidade de plugins ou P2P.
2. **`vod_url`**: Stream secundário. Se o campo `is_p2p == 1`, no app Android ele é roteado para o daemon C++ local (`http://127.0.0.1:7000/resource.m3u8`). No navegador, é utilizado se for HTTP direto.
3. **`down_url`**: Fallback em arquivo MP4 direto.

---

## 6. Configuração do Proxy Vite (Bypass de CORS no Navegador)

No arquivo `vite.config.ts`, a rota `/api/filmbr` foi configurada para evitar erros de CORS no desenvolvimento web:

```typescript
// vite.config.ts
proxy: {
  '/api/filmbr': {
    target: 'https://filmbr.i2s1n.com',
    changeOrigin: true,
    rewrite: (p) => p.replace(/^\/api\/filmbr/, ''),
    secure: false,
    headers: {
      'User-Agent': 'okhttp/3.14.9',
      'app_id': 'filmbr',
      'package_name': 'com.starshort.minishort',
      'version': '40000',
      'sys_platform': '2',
      'channel_code': 'filmbr_1001',
      'is_vvv': '0',
      'is_language': 'pt',
      'is_display': 'GMT-03:00',
    },
  },
}
```

---

## 7. Banco de Dados Neon Postgres (`play_streaming_catalog`)

O banco serverless Neon armazena o catálogo completo pronto para carregamento imediato:

- **Tabela**: `play_streaming_catalog`
- **Colunas principais**:
  - `id`: Código identificador (`stream-1644785443`, etc.)
  - `title`: Nome do filme, série ou anime
  - `type`: `Movies`, `Series` ou `Animes`
  - `year`: Ano de lançamento (ex: `2026`)
  - `rating`: Nota de avaliação (ex: `7.8`)
  - `hero_image`: Imagem de destaque (banner horizontal)
  - `card_image`: Imagem de capa (poster vertical)
  - `duration_label`: Rótulo de duração (ex: `5 Eps` ou `2h 10m`)
  - `is_hero_featured`: Booleano para destaque no carrossel principal

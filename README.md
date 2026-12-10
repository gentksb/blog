# README

This is gensobunya's bike blog repository.

[Go to website](http://blog.gensobunya.net)

## Build & Deploy Pipeline

### Build for

Cloudflare Workers + Static Assets (w/ KV)

### Local Development

```bash
# Setup authentication
pnpm exec cf auth login

# Development server (Astro only)
pnpm dev

# Development with Workers environment
pnpm dev:cf

# Build
pnpm build
```

Deployment runs on Cloudflare via the GitHub repository integration. Do not deploy from a local machine.

### Environment Variables

See `secrets` in `cloudflare.config.ts` for the canonical list of required secrets. For local development, put them in `.dev.vars`.

## Operation

### KVキャッシュの全削除

本番の `OGP_DATASTORE` / `PAAPI_DATASTORE` のキーを全件削除する。実行前に件数を表示して確認を求める。`jq` と `cf auth login` 済みの環境が必要。

```bash
script/clear_kv_cache.sh OGP_DATASTORE
```

## Maintenance Tools

### 画像リサイズスクリプト

リポジトリサイズ縮小のため、`src/content/`配下の大きな画像ファイルを一括リサイズするスクリプトを提供しています。

**実行方法**:

```bash
script/resize_images.sh
```

**処理内容**:

- 対象： `src/content/`配下の画像ファイル（jpg, jpeg, png, webp）
- 条件： 横幅1200px以上の画像のみ
- 処理： 横幅1200px以下にリサイズ（アスペクト比維持）
- 安全性： 処理前にバックアップ作成、エラー時は自動復元

**注意事項**:

- 1回限りの実行を想定したスクリプトです
- 実行前に重要なファイルをバックアップしてください
- ImageMagickが必要です（`identify`, `mogrify`コマンド）

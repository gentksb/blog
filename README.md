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

See `secrets` in `cloudflare.config.ts` for the canonical list of secrets.

`pnpm dev` and `pnpm test:light` work without any secrets. Amazon cards then link to the product page without its name or image.

To render Amazon cards or run `pnpm test` locally, use the 1Password CLI. All you need is the CLI and a sign-in with an account that can read the referenced item.

```bash
pnpm dev:op

# Calls the real Amazon API
mkdir -p dist/client
op run --env-file=op.env -- pnpm test
```

`op.env` contains only `op://` secret references, written with vault and item IDs. Never put secret values in it. Moving the item to another vault changes its ID, so update `op.env` when you do.

Without the 1Password CLI, pass these as environment variables or put them in `.dev.vars`:

- `CREATORS_CREDENTIAL_ID`
- `CREATORS_CREDENTIAL_SECRET`
- `CREATORS_CREDENTIAL_VERSION`
- `PARTNER_TAG`

If `.dev.vars` exists, only its contents are used and environment variables are ignored. Remove it before using `pnpm dev:op`.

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

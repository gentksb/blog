#!/bin/bash

# 本番KVキャッシュ全削除スクリプト
# 使い方: script/clear_kv_cache.sh <OGP_DATASTORE|PAAPI_DATASTORE>

set -euo pipefail

BINDING="${1:-}"

# cloudflare.config.ts の本番側 namespace ID と揃える
case "$BINDING" in
OGP_DATASTORE) NAMESPACE_ID="399b75e90505478b86435d8af75404d7" ;;
PAAPI_DATASTORE) NAMESPACE_ID="64fddb5e468e4954a9e2a2ee07d9b709" ;;
*)
    echo "使い方: $0 <OGP_DATASTORE|PAAPI_DATASTORE>" >&2
    exit 1
    ;;
esac

echo "$BINDING キャッシュ全削除スクリプト"
echo "============================================"

if ! command -v jq &>/dev/null; then
    echo "ERROR: jq コマンドが見つかりません。brew install jq などでインストールしてください" >&2
    exit 1
fi

if ! pnpm exec cf auth whoami 2>/dev/null | jq -e '.authenticated == true' >/dev/null; then
    echo "ERROR: Cloudflare に未認証です。pnpm exec cf auth login を実行してください" >&2
    exit 1
fi

TEMP_DIR=$(mktemp -d "/tmp/${BINDING}_delete_XXXXXX")
KEYS_FILE="$TEMP_DIR/keys.json"
trap 'rm -rf "$TEMP_DIR"' EXIT

echo "Step 1: $BINDING からキー一覧を取得中..."

echo '[]' >"$KEYS_FILE"
CURSOR=""
while :; do
    CURSOR_ARGS=()
    [[ -n "$CURSOR" ]] && CURSOR_ARGS=(--cursor "$CURSOR")
    if ! pnpm exec cf kv keys list --namespace-id "$NAMESPACE_ID" ${CURSOR_ARGS[@]+"${CURSOR_ARGS[@]}"} \
        >"$TEMP_DIR/page.json" 2>"$TEMP_DIR/page.err"; then
        echo "ERROR: キー一覧の取得に失敗しました" >&2
        cat "$TEMP_DIR/page.err" >&2
        exit 1
    fi
    if ! jq -e 'type == "array"' "$TEMP_DIR/page.json" >/dev/null; then
        echo "ERROR: cf の出力を JSON 配列として解釈できませんでした。取得した出力は以下のとおりです" >&2
        head -n 20 "$TEMP_DIR/page.json" >&2 || true
        exit 1
    fi
    jq -s '.[0] + [.[1][].name]' "$KEYS_FILE" "$TEMP_DIR/page.json" >"$TEMP_DIR/merged.json"
    mv "$TEMP_DIR/merged.json" "$KEYS_FILE"

    CURSOR=$(sed -n 's/^result_info: //p' "$TEMP_DIR/page.err" | jq -r '.cursor // ""')
    [[ -z "$CURSOR" ]] && break
done

KEY_COUNT=$(jq length "$KEYS_FILE")
echo "見つかったキー数: $KEY_COUNT"

if ((KEY_COUNT == 0)); then
    echo "削除するキーがありません"
    exit 0
fi

echo ""
echo "警告: この操作は取り消しできません！"
echo "$BINDING から $KEY_COUNT 個のキーを削除します"
echo ""
REPLY=""
read -rp "続行しますか？ (y/N): " -n 1 REPLY || true
echo

if [[ ! "$REPLY" =~ ^[Yy]$ ]]; then
    echo "キャンセルされました"
    exit 1
fi

echo "Step 2: バッチ削除を実行中..."
# bulk-delete は1リクエスト10,000件まで
CHUNK_SIZE=10000
for ((OFFSET = 0; OFFSET < KEY_COUNT; OFFSET += CHUNK_SIZE)); do
    CHUNK=$(jq -c ".[$OFFSET:$((OFFSET + CHUNK_SIZE))]" "$KEYS_FILE")
    if ! pnpm exec cf kv keys bulk-delete --namespace-id "$NAMESPACE_ID" --force --body "$CHUNK"; then
        echo "ERROR: バッチ削除に失敗しました。上の cf の出力を確認してください" >&2
        exit 1
    fi
done

echo "$BINDING キャッシュの削除が完了しました"

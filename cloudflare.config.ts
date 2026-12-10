import { bindings, defineConfig, triggers } from "cf/config"

const secrets = {
  CREATORS_CREDENTIAL_ID: bindings.secret(),
  CREATORS_CREDENTIAL_SECRET: bindings.secret(),
  CREATORS_CREDENTIAL_VERSION: bindings.secret(),
  PARTNER_TAG: bindings.secret(),
  SLACK_WEBHOOK_URL: bindings.secret(),
  GITHUB_MERGE_SCHEDULE_TOKEN: bindings.secret()
}

// PAAPI は Creators API の 429 を避けるため Preview でも本番キャッシュを共有する
const PAAPI_DATASTORE = bindings.kv({ id: "64fddb5e468e4954a9e2a2ee07d9b709" })

export default defineConfig((ctx) => ({
  worker: {
    name: "blog",
    compatibilityDate: "2024-09-23",
    compatibilityFlags: ["nodejs_compat", "global_fetch_strictly_public"],
    entrypoint: "./src/worker.ts",
    previewUrls: true,
    // OGP 取得の subrequest を東京近傍から出す。国外 colo からだと Yahoo! JAPAN が遅延・500・403（EEA/英国）を返す
    placement: {
      region: "aws:ap-northeast-1"
    },
    observability: {
      issues: { enabled: true },
      logs: {
        enabled: true,
        headSamplingRate: 1,
        persist: true,
        invocationLogs: true
      },
      traces: {
        enabled: true,
        headSamplingRate: 1,
        persist: true
      }
    },
    assets: {
      // AIエージェント判定のため記事ページはWorkerを先に実行
      runWorkerFirst: ["/post/*"]
    },
    domains: ["blog.gensobunya.net"],
    // Preview のアップロードは triggers フィールドを受け付けない
    ...(ctx.isPreview
      ? {}
      : {
          triggers: [
            // 予約マージの判定。期日到来のPRがあれば merge-schedule.yml を workflow_dispatch で起動する
            triggers.scheduled({ schedule: "*/5 * * * *" })
          ]
        }),
    env: {
      ...secrets,
      OGP_DATASTORE: bindings.kv({
        id: ctx.isPreview
          ? "0f58f79f97954e50b2827ef25df87110"
          : "399b75e90505478b86435d8af75404d7"
      }),
      PAAPI_DATASTORE,
      ASSETS: bindings.assets()
    }
  }
}))

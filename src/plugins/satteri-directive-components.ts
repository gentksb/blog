import { defineMdastPlugin } from "satteri"
import type {
  LeafDirective,
  MdastTarget,
  MdastVisitorContext,
  MdxJsxFlowElement,
  TextDirective
} from "satteri"

import { DIRECTIVES, isDirectiveName } from "../lib/directives"

type PhrasingContent = TextDirective["children"][number]

const isInlineDirective = (
  node: Readonly<MdastTarget>
): node is TextDirective | LeafDirective =>
  node.type === "textDirective" || node.type === "leafDirective"

const restoreDescendants = (
  node: PhrasingContent,
  ctx: MdastVisitorContext
): PhrasingContent[] => {
  if (node.type === "textDirective") return restoreAsText(node, ctx)
  if (!("children" in node)) return [node]
  return [
    {
      ...node,
      children: node.children.flatMap((child) => restoreDescendants(child, ctx))
    } as PhrasingContent
  ]
}

/**
 * テキスト・リーフディレクティブを書かれたままの文字列に戻す。
 * ラベル内の強調やリンクを保つため、子ノードの前後だけをソースから切り出す。
 */
const restoreAsText = (
  node: Readonly<TextDirective | LeafDirective>,
  ctx: MdastVisitorContext
): PhrasingContent[] => {
  const children = node.children.flatMap((child) =>
    restoreDescendants(child, ctx)
  )
  const start = node.position?.start.offset
  const end = node.position?.end.offset
  // 位置情報を持たないノードではラベルの括弧や属性を再現できないため、名前と子だけで組み立てる
  if (start === undefined || end === undefined) {
    const colons = node.type === "leafDirective" ? "::" : ":"
    return [{ type: "text", value: `${colons}${node.name}` }, ...children]
  }

  const firstChildStart = node.children[0]?.position?.start.offset
  const lastChildEnd = node.children.at(-1)?.position?.end.offset
  if (firstChildStart === undefined || lastChildEnd === undefined) {
    return [{ type: "text", value: ctx.source.slice(start, end) }]
  }
  return [
    { type: "text", value: ctx.source.slice(start, firstChildStart) },
    ...children,
    { type: "text", value: ctx.source.slice(lastChildEnd, end) }
  ]
}

// 外側のディレクティブを置換した時点で内側への変換は破棄されるため、内側は外側の復元でまとめて処理する
const isInsideInlineDirective = (
  node: Readonly<MdastTarget>,
  ctx: MdastVisitorContext
): boolean => {
  for (let p = ctx.parent(node); p; p = ctx.parent(p)) {
    if (isInlineDirective(p)) return true
  }
  return false
}

export function directiveComponentPlugin() {
  return defineMdastPlugin({
    name: "directive-components",
    options: { position: true },
    containerDirective(node) {
      if (!isDirectiveName(node.name)) return

      return {
        type: "mdxJsxFlowElement",
        name: DIRECTIVES[node.name].component,
        attributes: [],
        children: node.children
      } satisfies MdxJsxFlowElement
    },
    // satteri の directive 機能はテキスト・リーフディレクティブだけを無効化できない。
    // 本文中の 1:30 や 12:00 が `:30` `:00` として解析され表示から消えるため、原文へ戻す
    textDirective(node, ctx) {
      if (isInsideInlineDirective(node, ctx)) return
      ctx.replaceNode(node, restoreAsText(node, ctx))
    },
    leafDirective(node, ctx) {
      return { type: "paragraph", children: restoreAsText(node, ctx) }
    }
  })
}

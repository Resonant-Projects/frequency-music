import type { BlockNode, InlineNode, TableNode } from "@tanstack/markdown";
import { parseMarkdown } from "@tanstack/markdown/parser";
import type { JSX } from "@solidjs/web";
import { createMemo, For } from "solid-js";
import { css } from "../../../styled-system/css";
import { focusRingStyle } from "./detail-styles";

const prose = {
  h1: (props: JSX.HTMLAttributes<HTMLHeadingElement>) => (
    <h1
      class={css({
        color: "zodiac.cream",
        fontFamily: "display",
        fontSize: "2xl",
        fontWeight: "normal",
        lineHeight: "display",
        mt: "6",
        mb: "3",
      })}
      {...props}
    />
  ),
  h2: (props: JSX.HTMLAttributes<HTMLHeadingElement>) => (
    <h2
      class={css({
        color: "zodiac.gold",
        fontFamily: "display",
        fontSize: "xl",
        mt: "5",
        mb: "2",
      })}
      {...props}
    />
  ),
  h3: (props: JSX.HTMLAttributes<HTMLHeadingElement>) => (
    <h3
      class={css({
        color: "zodiac.gold",
        fontFamily: "display",
        fontSize: "lg",
        mt: "4",
        mb: "2",
      })}
      {...props}
    />
  ),
  h4: (props: JSX.HTMLAttributes<HTMLHeadingElement>) => (
    <h4
      class={css({
        color: "zodiac.cream/92",
        fontFamily: "display",
        fontSize: "md",
        mt: "4",
        mb: "2",
      })}
      {...props}
    />
  ),
  p: (props: JSX.HTMLAttributes<HTMLParagraphElement>) => (
    <p
      class={css({
        color: "zodiac.cream/82",
        fontFamily: "display",
        fontSize: "md",
        lineHeight: "prose",
        mb: "3",
      })}
      {...props}
    />
  ),
  blockquote: (props: JSX.BlockquoteHTMLAttributes<HTMLQuoteElement>) => (
    <blockquote
      class={css({
        borderLeftWidth: "2px",
        borderLeftStyle: "solid",
        borderLeftColor: "zodiac.gold/40",
        color: "zodiac.cream/74",
        fontFamily: "display",
        fontStyle: "italic",
        lineHeight: "prose",
        my: "5",
        pl: "4",
      })}
      {...props}
    />
  ),
  ul: (props: JSX.HTMLAttributes<HTMLUListElement>) => (
    <ul
      class={css({
        listStyleType: "disc",
        pl: "6",
        mb: "3",
        display: "flex",
        flexDirection: "column",
        gap: "1",
      })}
      {...props}
    />
  ),
  ol: (props: JSX.OlHTMLAttributes<HTMLOListElement>) => (
    <ol
      class={css({
        listStyleType: "decimal",
        pl: "6",
        mb: "3",
        display: "flex",
        flexDirection: "column",
        gap: "1",
      })}
      {...props}
    />
  ),
  li: (props: JSX.HTMLAttributes<HTMLLIElement>) => (
    <li
      class={css({
        color: "zodiac.cream/82",
        fontFamily: "display",
        fontSize: "md",
        lineHeight: "prose",
      })}
      {...props}
    />
  ),
  hr: (props: JSX.HTMLAttributes<HTMLHRElement>) => (
    <hr
      class={css({
        border: "none",
        borderTopWidth: "1px",
        borderTopStyle: "solid",
        borderTopColor: "zodiac.gold/22",
        my: "6",
      })}
      {...props}
    />
  ),
  strong: (props: JSX.HTMLAttributes<HTMLElement>) => (
    <strong
      class={css({ color: "zodiac.cream/95", fontWeight: "bold" })}
      {...props}
    />
  ),
  em: (props: JSX.HTMLAttributes<HTMLElement>) => (
    <em class={css({ fontStyle: "italic" })} {...props} />
  ),
  pre: (props: JSX.HTMLAttributes<HTMLPreElement>) => (
    <pre
      class={css({
        bg: "zodiac.void/50",
        borderRadius: "l1",
        fontFamily: "mono",
        fontSize: "sm",
        lineHeight: "dense",
        overflow: "auto",
        p: "3",
        mb: "3",
      })}
      {...props}
    />
  ),
  code: (props: JSX.HTMLAttributes<HTMLElement>) => (
    <code
      class={[
        css({
          fontFamily: "mono",
          fontSize: "sm",
          bg: "zodiac.gold/8",
          borderRadius: "sm",
          px: "1",
          py: "0.5",
        }),
        props.class,
      ]}
    >
      {props.children}
    </code>
  ),
  a: (props: JSX.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a
      class={css({
        color: "zodiac.gold",
        textDecoration: "none",
        _hover: { textDecoration: "underline" },
      })}
      {...props}
    />
  ),
};

const headings = {
  1: prose.h1,
  2: prose.h2,
  3: prose.h3,
  4: prose.h4,
  5: (props: JSX.HTMLAttributes<HTMLHeadingElement>) => <h5 {...props} />,
  6: (props: JSX.HTMLAttributes<HTMLHeadingElement>) => <h6 {...props} />,
};

function renderInlines(nodes: InlineNode[]): JSX.Element {
  return <For each={nodes}>{renderInline}</For>;
}

function renderInline(node: InlineNode): JSX.Element {
  switch (node.type) {
    case "text":
      return node.value;
    case "inlineCode":
      return <prose.code>{node.value}</prose.code>;
    case "strong":
      return <prose.strong>{renderInlines(node.children)}</prose.strong>;
    case "emphasis":
      return <prose.em>{renderInlines(node.children)}</prose.em>;
    case "link":
      return (
        <prose.a href={node.href} title={node.title} target="_self">
          {renderInlines(node.children)}
        </prose.a>
      );
    case "image":
      return (
        <img src={node.src || undefined} alt={node.alt} title={node.title} />
      );
    case "break":
      return <br />;
    case "inlineHtml":
    case "strike":
    case "footnoteReference":
    case "inlineComponent":
      return null;
  }
}

function renderBlock(node: BlockNode, tight = false): JSX.Element {
  switch (node.type) {
    case "heading": {
      const Heading = headings[node.depth];
      return <Heading>{renderInlines(node.children)}</Heading>;
    }
    case "paragraph":
      return tight ? (
        renderInlines(node.children)
      ) : (
        <prose.p>{renderInlines(node.children)}</prose.p>
      );
    case "code":
      return (
        <prose.pre>
          <prose.code class={node.lang ? `language-${node.lang}` : undefined}>
            {node.value ? `${node.value}\n` : ""}
          </prose.code>
        </prose.pre>
      );
    case "blockquote":
      return (
        <prose.blockquote>
          <For each={node.children}>{(block) => renderBlock(block)}</For>
        </prose.blockquote>
      );
    case "list": {
      const items = (
        <For each={node.items}>
          {(item) => (
            <prose.li>
              <For each={item.children}>
                {(block) => renderBlock(block, !node.loose)}
              </For>
            </prose.li>
          )}
        </For>
      );
      return node.ordered ? (
        <prose.ol start={node.start === 1 ? undefined : node.start}>
          {items}
        </prose.ol>
      ) : (
        <prose.ul>{items}</prose.ul>
      );
    }
    case "thematicBreak":
      return <prose.hr />;
    case "table":
      return <MarkdownTable node={node} />;
    case "html":
    case "footnotes":
    case "callout":
    case "component":
      return null;
  }
}

function MarkdownTable(props: { node: TableNode }) {
  const alignment = props.node.align.map((explicit, column) => {
    if (explicit) return explicit;
    const numeric =
      props.node.rows.length > 0 &&
      props.node.rows.every((row) => {
        const [value, ...rest] = row[column].children;
        return (
          rest.length === 0 &&
          value?.type === "text" &&
          /^[+−-]?\d[\d,]*(?:\.\d+)?%?$/.test(value.value)
        );
      });
    return numeric ? "right" : "left";
  });

  return (
    <div
      role="region"
      aria-label="Scrollable table"
      tabindex={0}
      class={css({
        maxW: "full",
        overflowX: "auto",
        mb: "3",
        ...focusRingStyle,
      })}
    >
      <table
        class={css({
          minW: "full",
          w: "max-content",
          borderCollapse: "collapse",
          color: "zodiac.cream/82",
          fontFamily: "display",
          fontSize: "md",
          lineHeight: "dense",
          fontVariantNumeric: "tabular-nums",
          "& th, & td": {
            maxW: "xs",
            overflowWrap: "anywhere",
            px: "3",
            py: "2",
            verticalAlign: "top",
            borderBottom: "hairline",
            borderBottomColor: "zodiac.gold/22",
          },
          "& th": {
            color: "zodiac.cream",
            fontWeight: "bold",
          },
        })}
      >
        <thead>
          <tr>
            <For each={props.node.header}>
              {(cell, index) => (
                <th scope="col" style={{ "text-align": alignment[index()] }}>
                  {renderInlines(cell.children)}
                </th>
              )}
            </For>
          </tr>
        </thead>
        <tbody>
          <For each={props.node.rows}>
            {(row) => (
              <tr>
                <For each={row}>
                  {(cell, index) => (
                    <td style={{ "text-align": alignment[index()] }}>
                      {renderInlines(cell.children)}
                    </td>
                  )}
                </For>
              </tr>
            )}
          </For>
        </tbody>
      </table>
    </div>
  );
}

export function Markdown(props: { content: string }) {
  let entityDecoder: HTMLTemplateElement | undefined;
  const documentTree = createMemo(() =>
    parseMarkdown(props.content, {
      frontmatter: false,
      headingIds: false,
      footnoteSyntax: false,
      strikethrough: false,
      taskLists: false,
      allowHtml: true,
      decodeEntity(reference) {
        // Attribute parsing preserves unknown names that start with a known
        // entity. The parser supplies one reference and no literal quotes.
        entityDecoder ??= document.createElement("template");
        entityDecoder.innerHTML = `<i data-reference="${reference}"></i>`;
        return (
          entityDecoder.content.firstElementChild?.getAttribute(
            "data-reference",
          ) ?? reference
        );
      },
    }),
  );

  return (
    <div class={css({ maxW: "measure", minW: "0" })}>
      <For each={documentTree().children}>{(block) => renderBlock(block)}</For>
    </div>
  );
}

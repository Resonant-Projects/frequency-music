import type { JSX } from "@solidjs/web";
import { omit } from "solid-js";
import { css } from "../../../styled-system/css";

const base = css({
  borderRadius: "full",
  borderWidth: "1px",
  display: "inline-flex",
  fontFamily: "mono",
  fontSize: "micro",
  letterSpacing: "labelWider",
  overflowWrap: "anywhere",
  px: "2.5",
  py: "1",
  textTransform: "uppercase",
});

const toneStyles = {
  gold: css({
    borderColor: "zodiac.gold/45",
    color: "zodiac.gold",
  }),
  // 10px text takes the text-safe violet step (Lifted Violet Rule); the
  // border keeps the surface hue.
  violet: css({
    borderColor: "zodiac.violet/45",
    color: "zodiac.violetText",
  }),
  cream: css({
    borderColor: "zodiac.cream/38",
    color: "zodiac.cream",
  }),
} as const;

type UIBadgeProps = JSX.HTMLAttributes<HTMLSpanElement> & {
  tone?: keyof typeof toneStyles;
};

export function UIBadge(props: UIBadgeProps) {
  const rest = omit(props, "tone", "class");
  const tone = () => props.tone ?? "gold";
  return <span {...rest} class={[base, toneStyles[tone()], props.class]} />;
}

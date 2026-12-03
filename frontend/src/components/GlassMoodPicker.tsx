"use client";

import { setGlassMood, useGlassMood, GLASS_MOODS } from "@/lib/theme";
import { Modal } from "@/components/ui/Overlay";
import { Button } from "@/components/ui";

/**
 * GLASS'S MOOD, asked the moment Glass is tapped on Profile, the way Zine
 * asks for its stock: a pop-up, because a choice tucked under the tiles was
 * reported as something nobody would notice.
 *
 * Two thumbnails of the Home orb, each in its own mood, painted in fixed
 * colours (the tokens are the thing being chosen). Tapping one applies it to
 * the whole app at once, so it repaints behind the pop-up. Tapping Glass again
 * on Profile asks again.
 */
export default function GlassMoodPicker({ open, onClose }: { open: boolean; onClose: () => void }) {
  const mood = useGlassMood();
  return (
    <Modal
      open={open}
      onClose={onClose}
      label="Glass mood"
      maxWidth="max-w-sm"
      footer={
        <Button full onClick={onClose}>
          Use {mood === "night" ? "night" : "day"}
        </Button>
      }
    >
      <h2 className="glass-title">Day or night?</h2>
      <p className="mt-2 text-callout text-text-2">
        Same glass, two lights. Tap one to see it on the whole app. Tap Glass again any time to swap.
      </p>
      <div role="radiogroup" aria-label="Glass mood" className="grid grid-cols-2 gap-3 pb-2 pt-5">
        {GLASS_MOODS.map((m) => {
          const on = m.id === mood;
          const [warm, amber, cool] = m.glow;
          return (
            <button
              key={m.id}
              role="radio"
              aria-checked={on}
              onClick={() => setGlassMood(m.id)}
              className="@container flex flex-col items-start rounded-[24px] p-3 text-left transition-[scale] duration-150 active:scale-[0.97]"
              style={{
                background: m.ground,
                color: m.ink,
                boxShadow: on
                  ? `0 0 0 3px var(--color-ink-0), 0 0 0 5px var(--color-text-1)`
                  : "0 0 0 1px var(--color-line)",
              }}
            >
              <span
                aria-hidden
                className="relative mx-auto mt-1 grid aspect-square w-[86%] place-items-center overflow-hidden rounded-full"
                style={{
                  backgroundColor: m.id === "night" ? "#2a1208" : "#c93a17",
                  backgroundImage: [
                    `radial-gradient(62% 62% at 22% 18%, ${warm}, transparent)`,
                    `radial-gradient(58% 58% at 88% 14%, ${amber}, transparent)`,
                    `radial-gradient(70% 58% at 30% 92%, ${warm}, transparent)`,
                    `radial-gradient(48% 48% at 96% 92%, ${cool}, transparent)`,
                  ].join(", "),
                }}
              >
                <span
                  className="leading-none text-white"
                  style={
                    m.id === "night"
                      ? { fontFamily: "var(--font-dots-src), monospace", fontWeight: 900, fontSize: "24cqw" }
                      : { fontFamily: "var(--font-glass-src), sans-serif", fontWeight: 300, fontSize: "26cqw", letterSpacing: "-0.05em" }
                  }
                >
                  82
                </span>
                {/* A still stand-in for the glass: a soft lens on the figure. */}
                <span
                  className="absolute rounded-full"
                  style={{
                    width: "40%",
                    height: "40%",
                    right: "12%",
                    top: "18%",
                    background: "radial-gradient(circle at 35% 30%, rgb(255 255 255 / 0.55), rgb(255 255 255 / 0.08) 45%, rgb(255 255 255 / 0.18) 100%)",
                    boxShadow: "inset 0 0 0 1px rgb(255 255 255 / 0.5)",
                  }}
                />
              </span>
              <span className="mt-3 block text-[1.0625rem] font-medium leading-none" style={{ fontFamily: "var(--font-glass-src), sans-serif" }}>
                {m.name}
              </span>
              <span className="mt-1 block text-[0.8125rem] leading-none opacity-70" style={{ fontFamily: "var(--font-glass-src), sans-serif" }}>
                {m.note}
              </span>
            </button>
          );
        })}
      </div>
    </Modal>
  );
}

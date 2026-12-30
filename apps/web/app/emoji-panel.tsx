"use client";

// The full emoji picker itself (emoji-picker-react, its data bundled: nothing is fetched, the glyphs are the system's).
// Only ever loaded through emoji-picker.tsx's lazy wrapper, so its ~65 kB stays out of the chat until it's first opened.

import EmojiPicker, { EmojiStyle, SuggestionMode, Theme } from "emoji-picker-react";
import { useSyncExternalStore } from "react";

/** Whether the app is drawn dark now (its `dark` class), followed as it changes. */
function useDark(): boolean {
  return useSyncExternalStore(
    (changed) => {
      const watch = new MutationObserver(changed);
      watch.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
      return () => watch.disconnect();
    },
    () => document.documentElement.classList.contains("dark"),
    () => false,
  );
}

export default function EmojiPanel({ onPick, width, height }: { onPick: (emoji: string) => void; width: number; height: number }) {
  const dark = useDark();
  return (
    <EmojiPicker
      className="emoji-panel"
      onEmojiClick={(data) => onPick(data.emoji)}
      emojiStyle={EmojiStyle.NATIVE}
      theme={dark ? Theme.DARK : Theme.LIGHT}
      suggestedEmojisMode={SuggestionMode.RECENT}
      lazyLoadEmojis
      autoFocusSearch={false}
      previewConfig={{ showPreview: false }}
      searchPlaceholder="Search emoji"
      width={width}
      height={height}
    />
  );
}

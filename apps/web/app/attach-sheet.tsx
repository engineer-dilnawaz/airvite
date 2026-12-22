"use client";

import { useRef } from "react";
import { BottomSheet, CameraIcon, ClipboardIcon, FileIcon, ImageIcon } from "./ui";

/**
 * The Attach sheet, as the phones' AttachSheet: a sheet from the bottom with one row per way to attach, each a round
 * tinted icon, its name and a line on what it sends, the rows rising in one after another. Choosing one closes it and
 * opens the picker for its kind. The camera is offered only where there is one to open (phones and tablets in a
 * browser). Opened by the + beside the message box and by "Add more" under picked files. The pickers stay mounted
 * while the sheet is shut, so a phone's picker can deliver the files after the sheet is gone. Clipboard comes last,
 * only from the + and only where there's something to list (`onClipboard`).
 */
export function AttachSheet({
  open,
  onClose,
  onFiles,
  onClipboard,
}: {
  open: boolean;
  onClose: () => void;
  onFiles: (files: File[]) => void;
  /** Opens the Clipboard picker; without it, no Clipboard row. */
  onClipboard?: () => void;
}) {
  const documentRef = useRef<HTMLInputElement>(null);
  const mediaRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const received = (e: React.ChangeEvent<HTMLInputElement>) => {
    onFiles([...(e.target.files ?? [])]);
    e.target.value = "";
  };
  const camera = typeof window !== "undefined" && matchMedia("(pointer: coarse)").matches;
  const pick = (input: React.RefObject<HTMLInputElement | null>) => () => input.current?.click();
  const options = [
    { label: "Photos & videos", hint: "From your gallery, at full quality", icon: <ImageIcon size={23} />, tint: "#007bfc", run: pick(mediaRef) },
    ...(camera ? [{ label: "Camera", hint: "Take a photo or record a video", icon: <CameraIcon size={23} />, tint: "#ff2e74", run: pick(cameraRef) }] : []),
    { label: "Files", hint: "Documents, audio, anything; zip a folder to send it", icon: <FileIcon size={23} />, tint: "#7f66ff", run: pick(documentRef) },
    ...(onClipboard ? [{ label: "Clipboard", hint: "Something you copied, or a clip shared with you", icon: <ClipboardIcon size={23} />, tint: "#d97706", run: onClipboard }] : []),
  ];
  return (
    <>
      <input ref={documentRef} type="file" multiple className="hidden" onChange={received} />
      <input ref={mediaRef} type="file" multiple accept="image/*,video/*" className="hidden" onChange={received} />
      <input ref={cameraRef} type="file" accept="image/*,video/*" capture="environment" className="hidden" onChange={received} />
      {open && (
        <BottomSheet label="Attach" onClose={onClose}>
          <div className="px-2 pb-3">
            {options.map((o, i) => (
              <button
                key={o.label}
                onClick={() => {
                  onClose();
                  o.run();
                }}
                style={{ animationDelay: `${35 * i}ms` }}
                className="attach-row flex w-full items-center px-3 py-[9px] text-left transition-colors sq-18 hover:bg-hover"
              >
                <span
                  className="flex size-12 shrink-0 items-center justify-center rounded-full"
                  style={{ color: o.tint, background: `color-mix(in srgb, ${o.tint} var(--attach-tint), transparent)` }}
                >
                  {o.icon}
                </span>
                <span className="m3 ml-4 min-w-0 flex-1">
                  <span className="block truncate text-[16px] font-semibold text-foreground">{o.label}</span>
                  <span className="block truncate text-[13px] text-muted">{o.hint}</span>
                </span>
              </button>
            ))}
          </div>
        </BottomSheet>
      )}
    </>
  );
}

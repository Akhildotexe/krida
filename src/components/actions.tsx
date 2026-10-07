import { AnimatePresence, motion } from "motion/react";
import { toast } from "sonner";
import { CheckIcon, PlusIcon } from "@phosphor-icons/react";
import { useRate, useRating, useSaved, useSetSaved } from "../lib/mine";
import { RateMenu } from "./taste";
import { cx, IconButton } from "./ui";

type CardItem = { id: string; type: "movie" | "series"; name: string; poster?: string; year?: string };

export function SaveButton({ saved, onToggle, size = "lg" }: { saved: boolean; onToggle: () => void; size?: "sm" | "lg" }) {
  return (
    <IconButton
      label={saved ? "Remove from My list" : "Add to My list"}
      size={size}
      tone="glass"
      aria-pressed={saved}
      onClick={onToggle}
    >
      <span className={cx("relative grid place-items-center", size === "lg" ? "size-6" : "size-4")}>
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.span
            key={saved ? "saved" : "add"}
            initial={{ opacity: 0, scale: 0.25, filter: "blur(4px)" }}
            animate={{ opacity: 1, scale: 1, filter: "blur(0px)" }}
            exit={{ opacity: 0, scale: 0.25, filter: "blur(4px)" }}
            transition={{ type: "spring", duration: 0.3, bounce: 0 }}
            className="grid place-items-center"
          >
            {saved ? <CheckIcon weight="bold" className="text-accent" /> : <PlusIcon weight="bold" />}
          </motion.span>
        </AnimatePresence>
      </span>
    </IconButton>
  );
}

/**
 * Save and rate from a poster, without opening the title. `undo` is for lists of saved titles, where
 * removing one makes its card leave: the toast is the only place left to take it back.
 */
export function CardActions({ item, undo }: { item: CardItem; undo?: boolean }) {
  const saved = useSaved(item.id) ?? false;
  const rating = useRating(item.id);
  const setSaved = useSetSaved();
  const rate = useRate();
  const saveItem = { type: item.type, imdbId: item.id, name: item.name, poster: item.poster, year: item.year };
  return (
    <>
      <SaveButton
        size="sm"
        saved={saved}
        onToggle={() => {
          const removed = setSaved(saveItem, !saved);
          if (saved && undo)
            toast(`Removed ${item.name} from My list`, {
              duration: 6000,
              action: {
                label: "Undo",
                onClick: () => void removed.then((addedAt) => setSaved(saveItem, true, addedAt ?? undefined)),
              },
            });
        }}
      />
      <RateMenu
        size="sm"
        align="end"
        value={rating}
        onChange={(value) => rate({ id: item.id, type: item.type, name: item.name, poster: item.poster }, value)}
      />
    </>
  );
}

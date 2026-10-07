import { AnimatePresence, motion } from "motion/react";
import { toast } from "sonner";
import { CheckIcon, PlusIcon } from "@phosphor-icons/react";
import { useRate, useRating, useSaved, useSetSaved } from "../lib/mine";
import { RateMenu } from "./taste";
import { cx, IconButton } from "./ui";

type CardItem = { id: string; type: "movie" | "series"; name: string; poster?: string; year?: string };

export function SaveButton({ saved, onToggle, size = "lg", loading = false }: {
  saved: boolean;
  onToggle: () => void;
  size?: "sm" | "lg";
  loading?: boolean;
}) {
  return (
    <IconButton
      label={saved ? "Remove from My list" : "Add to My list"}
      size={size}
      tone="glass"
      aria-pressed={saved}
      aria-busy={loading}
      aria-disabled={loading}
      onClick={() => !loading && onToggle()}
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
  const saved = useSaved(item.id);
  const rating = useRating(item.id);
  const setSaved = useSetSaved();
  const rate = useRate();
  const saveItem = { type: item.type, imdbId: item.id, name: item.name, poster: item.poster, year: item.year };
  return (
    <>
      <SaveButton
        size="sm"
        saved={saved ?? false}
        loading={saved === undefined}
        onToggle={() => {
          const removed = setSaved(saveItem, !saved);
          if (saved && undo)
            void removed.then((addedAt) => {
              if (addedAt === null) return;
              toast(`Removed ${item.name} from My list`, {
                duration: 6000,
                action: {
                  label: "Undo",
                  onClick: () => void setSaved(saveItem, true, addedAt),
                },
              });
            });
        }}
      />
      <RateMenu
        size="sm"
        align="end"
        item={item}
        value={rating ?? null}
        loading={rating === undefined}
        onChange={(change) => rate({ id: item.id, type: item.type, name: item.name, poster: item.poster }, change)}
      />
    </>
  );
}

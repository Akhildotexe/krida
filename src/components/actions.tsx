import { useRate, useRating } from "../lib/mine";
import { RateMenu } from "./taste";
import { StatusButton, type StatusItem } from "./watchStatus";
import { CardSuggest } from "../features/party/partyActions";

export function CardActions({ item, undo }: { item: StatusItem; undo?: boolean }) {
  const rating = useRating(item.id);
  const rate = useRate();
  return <>
    <CardSuggest item={item} />
    <StatusButton item={item} size="sm" undo={undo} />
    <RateMenu size="sm" align="end" item={item} value={rating ?? null} loading={rating === undefined}
      onChange={(change) => rate({ id: item.id, type: item.type, name: item.name, poster: item.poster }, change)} />
  </>;
}

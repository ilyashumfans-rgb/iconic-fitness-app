import type { CoachCategory } from "@workspace/api-client-react";
import { ScrollView } from "react-native";

import { Chip } from "@/components/ui-bits";

/** Child category chips shown directly under a parent; selecting one scopes the roster. */
export function SubcategoryChips({ items, selectedId, onSelect }: {
  items: CoachCategory[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  if (items.length === 0) return null;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingBottom: 14 }} testID="subcategory-filter">
      {items.map((s) => <Chip key={s.id} label={s.title} active={selectedId === s.id} onPress={() => onSelect(s.id)} />)}
    </ScrollView>
  );
}

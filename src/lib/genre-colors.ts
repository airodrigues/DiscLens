// Literal class names so Tailwind's scanner generates every one of them.
const SLOT_CLASSES = ['bg-bar', 'bg-s1', 'bg-s2', 'bg-s3', 'bg-s4', 'bg-s5', 'bg-s6'];

/** Tailwind background class for a genre slot: 1..6 are series colors, 0 ("Outros") is the neutral bar. */
export function slotClass(slot: number): string {
	return SLOT_CLASSES[slot >= 1 && slot <= 6 ? slot : 0];
}

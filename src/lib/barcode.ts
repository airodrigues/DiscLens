// Barcode text rules shared by the Garimpo screen and the search endpoint. Pure, no imports.
const BARCODE = /^\d{8,14}$/;

/** True for a code made only of digits, 8 to 14 of them (EAN-8, UPC-A, EAN-13, GTIN-14). */
export function isBarcode(s: string): boolean {
	return BARCODE.test(s);
}

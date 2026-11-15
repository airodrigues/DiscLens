import type { Bucket } from './stats';

export type OffMapKind = 'region' | 'former' | 'other';

export interface PlacedCountries {
	/** id = ISO 3166 numeric as in the map file ('076'); sorted by count desc, then a2. */
	onMap: Array<{
		id: string;
		a2: string;
		count: number;
		/** Former-country rows folded into this country (counted in `count`); absent when none. */
		merged?: Array<{ discogs: string; count: number }>;
	}>;
	/** Sorted by count desc, then name. */
	offMap: Array<{ discogs: string; kind: OffMapKind; count: number }>;
}

// "Discogs name|a2|ISO numeric". One line per country; aliases are extra lines pointing at the same codes.
const RAW = `Afghanistan|AF|004
Albania|AL|008
Algeria|DZ|012
Andorra|AD|020
Angola|AO|024
Antigua & Barbuda|AG|028
Argentina|AR|032
Armenia|AM|051
Australia|AU|036
Austria|AT|040
Azerbaijan|AZ|031
Bahamas|BS|044
Bahrain|BH|048
Bangladesh|BD|050
Barbados|BB|052
Belarus|BY|112
Belgium|BE|056
Belize|BZ|084
Benin|BJ|204
Bhutan|BT|064
Bolivia|BO|068
Bosnia & Herzegovina|BA|070
Botswana|BW|072
Brazil|BR|076
Brunei|BN|096
Bulgaria|BG|100
Burkina Faso|BF|854
Burundi|BI|108
Cambodia|KH|116
Cameroon|CM|120
Canada|CA|124
Cape Verde|CV|132
Central African Republic|CF|140
Chad|TD|148
Chile|CL|152
China|CN|156
Colombia|CO|170
Comoros|KM|174
Congo, Democratic Republic of the|CD|180
Democratic Republic of the Congo|CD|180
Congo, Republic of the|CG|178
Republic of the Congo|CG|178
Costa Rica|CR|188
Croatia|HR|191
Cuba|CU|192
Cyprus|CY|196
Czech Republic|CZ|203
Czechia|CZ|203
Denmark|DK|208
Djibouti|DJ|262
Dominica|DM|212
Dominican Republic|DO|214
Ecuador|EC|218
Egypt|EG|818
El Salvador|SV|222
Equatorial Guinea|GQ|226
Eritrea|ER|232
Estonia|EE|233
Eswatini|SZ|748
Swaziland|SZ|748
Ethiopia|ET|231
Fiji|FJ|242
Finland|FI|246
France|FR|250
Gabon|GA|266
Gambia|GM|270
Georgia|GE|268
Germany|DE|276
Ghana|GH|288
Greece|GR|300
Grenada|GD|308
Guatemala|GT|320
Guinea|GN|324
Guinea-Bissau|GW|624
Guyana|GY|328
Haiti|HT|332
Honduras|HN|340
Hong Kong|HK|344
Hungary|HU|348
Iceland|IS|352
India|IN|356
Indonesia|ID|360
Iran|IR|364
Iraq|IQ|368
Ireland|IE|372
Israel|IL|376
Italy|IT|380
Ivory Coast|CI|384
Jamaica|JM|388
Japan|JP|392
Jordan|JO|400
Kazakhstan|KZ|398
Kenya|KE|404
Kiribati|KI|296
Kosovo|XK|383
Kuwait|KW|414
Kyrgyzstan|KG|417
Laos|LA|418
Latvia|LV|428
Lebanon|LB|422
Lesotho|LS|426
Liberia|LR|430
Libya|LY|434
Liechtenstein|LI|438
Lithuania|LT|440
Luxembourg|LU|442
Macao|MO|446
Macau|MO|446
Macedonia|MK|807
North Macedonia|MK|807
Madagascar|MG|450
Malawi|MW|454
Malaysia|MY|458
Maldives|MV|462
Mali|ML|466
Malta|MT|470
Marshall Islands|MH|584
Mauritania|MR|478
Mauritius|MU|480
Mexico|MX|484
Micronesia|FM|583
Moldova, Republic of|MD|498
Moldova|MD|498
Monaco|MC|492
Mongolia|MN|496
Montenegro|ME|499
Morocco|MA|504
Mozambique|MZ|508
Myanmar|MM|104
Namibia|NA|516
Nauru|NR|520
Nepal|NP|524
Netherlands|NL|528
New Zealand|NZ|554
Nicaragua|NI|558
Niger|NE|562
Nigeria|NG|566
North Korea|KP|408
Norway|NO|578
Oman|OM|512
Pakistan|PK|586
Palau|PW|585
Palestine|PS|275
Panama|PA|591
Papua New Guinea|PG|598
Paraguay|PY|600
Peru|PE|604
Philippines|PH|608
Poland|PL|616
Portugal|PT|620
Puerto Rico|PR|630
Qatar|QA|634
Romania|RO|642
Russia|RU|643
Rwanda|RW|646
Saint Kitts and Nevis|KN|659
Saint Lucia|LC|662
Saint Vincent and the Grenadines|VC|670
Samoa|WS|882
San Marino|SM|674
Sao Tome and Principe|ST|678
Saudi Arabia|SA|682
Senegal|SN|686
Serbia|RS|688
Seychelles|SC|690
Sierra Leone|SL|694
Singapore|SG|702
Slovakia|SK|703
Slovenia|SI|705
Solomon Islands|SB|090
Somalia|SO|706
South Africa|ZA|710
South Korea|KR|410
South Sudan|SS|728
Spain|ES|724
Sri Lanka|LK|144
Sudan|SD|729
Suriname|SR|740
Sweden|SE|752
Switzerland|CH|756
Syria|SY|760
Taiwan|TW|158
Tajikistan|TJ|762
Tanzania|TZ|834
Thailand|TH|764
Timor-Leste|TL|626
Togo|TG|768
Tonga|TO|776
Trinidad & Tobago|TT|780
Tunisia|TN|788
Turkey|TR|792
Turkmenistan|TM|795
Tuvalu|TV|798
Uganda|UG|800
Ukraine|UA|804
United Arab Emirates|AE|784
UK|GB|826
United Kingdom|GB|826
US|US|840
USA|US|840
United States|US|840
Uruguay|UY|858
Uzbekistan|UZ|860
Vanuatu|VU|548
Vatican City|VA|336
Venezuela|VE|862
Vietnam|VN|704
Yemen|YE|887
Zambia|ZM|894
Zimbabwe|ZW|716
Greenland|GL|304
New Caledonia|NC|540
Falkland Islands|FK|238
Western Sahara|EH|732`;

export const DISCOGS_COUNTRIES: Record<string, { a2: string; num: string }> = Object.fromEntries(
	RAW.split('\n').map((line) => {
		const [name, a2, num] = line.split('|');
		return [name, { a2, num }];
	})
);

const REGIONS: ReadonlySet<string> = new Set([
	'Europe', 'Worldwide', 'UK & Europe', 'UK & US', 'USA & Canada', 'US & Canada', 'Europe & US', 'UK, Europe & US',
	'Scandinavia', 'Benelux', 'France & Benelux', 'Germany, Austria, & Switzerland', 'Australasia',
	'Australia & New Zealand', 'North America (inc Mexico)', 'South America', 'Central America', 'Asia', 'Africa',
	'Middle East', 'South East Asia', 'Gulf Cooperation Council'
]);

const FORMER: ReadonlySet<string> = new Set([
	'USSR', 'Yugoslavia', 'Czechoslovakia', 'Serbia and Montenegro', 'Zaire', 'Burma'
]);

/** Former countries counted on a current country: Discogs name -> table name of the target. */
export const FOLDED_FORMER: Record<string, string> = { 'German Democratic Republic (GDR)': 'Germany' };

/** Groups Discogs pressing-country rows: drawable countries (summed per ISO id) and everything else, with a reason. */
export function placeCountries(rows: Bucket[], drawable: ReadonlySet<string>): PlacedCountries {
	const byId = new Map<string, PlacedCountries['onMap'][number]>();
	const off: PlacedCountries['offMap'] = [];
	const folded: Bucket[] = [];
	for (const row of rows) {
		if (Object.hasOwn(FOLDED_FORMER, row.label)) {
			folded.push(row);
			continue;
		}
		const c = Object.hasOwn(DISCOGS_COUNTRIES, row.label) ? DISCOGS_COUNTRIES[row.label] : undefined;
		if (c && drawable.has(c.num)) {
			const cur = byId.get(c.num);
			if (cur) cur.count += row.count;
			else byId.set(c.num, { id: c.num, a2: c.a2, count: row.count });
		} else {
			const kind: OffMapKind = c ? 'other' : REGIONS.has(row.label) ? 'region' : FORMER.has(row.label) ? 'former' : 'other';
			off.push({ discogs: row.label, kind, count: row.count });
		}
	}
	for (const row of folded) {
		const t = DISCOGS_COUNTRIES[FOLDED_FORMER[row.label]];
		if (t && drawable.has(t.num)) {
			const cur = byId.get(t.num) ?? { id: t.num, a2: t.a2, count: 0 };
			cur.count += row.count;
			(cur.merged ??= []).push({ discogs: row.label, count: row.count });
			byId.set(t.num, cur);
		} else {
			off.push({ discogs: row.label, kind: 'former', count: row.count });
		}
	}
	for (const c of byId.values()) {
		c.merged?.sort((a, b) => b.count - a.count || (a.discogs < b.discogs ? -1 : a.discogs > b.discogs ? 1 : 0));
	}
	return {
		onMap: [...byId.values()].sort((a, b) => b.count - a.count || a.a2.localeCompare(b.a2)),
		offMap: off.sort((a, b) => b.count - a.count || (a.discogs < b.discogs ? -1 : a.discogs > b.discogs ? 1 : 0))
	};
}

/** Color step of the map ramp: 0 = no data, 1: 1-5, 2: 6-20, 3: 21-60, 4: 61-200, 5: 201+. */
export function mapStep(count: number): 0 | 1 | 2 | 3 | 4 | 5 {
	if (count <= 0) return 0;
	if (count <= 5) return 1;
	if (count <= 20) return 2;
	if (count <= 60) return 3;
	if (count <= 200) return 4;
	return 5;
}

/** Localized country name; falls back to the code when Intl.DisplayNames is missing or throws. */
const displayNames = new Map<string, Intl.DisplayNames>();

export function countryName(a2: string, locale: string): string {
	try {
		let dn = displayNames.get(locale);
		if (!dn) {
			dn = new Intl.DisplayNames([locale], { type: 'region' });
			displayNames.set(locale, dn);
		}
		return dn.of(a2) ?? a2;
	} catch {
		return a2;
	}
}

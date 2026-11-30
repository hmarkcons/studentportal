// Relative imports with their extension, not "@/": the unit test writes a
// real workbook through this and reads it back (application-import-test),
// and it runs under plain Node, which has no path aliases.
import { addDropdownsAndHideSheets, listRange, type Dropdown } from "./xlsxDropdowns.ts";
import {
  APP_HELP_SHEET,
  APP_LIST_SHEET,
  APP_PROGRAMMES_SHEET,
  APP_SHEET,
  EXAMPLE_ROW,
  appColumnIndex,
  appGuideLines,
  appHelpRows,
  appTemplateColumns,
  type AppImportScope,
} from "./applicationImportSheet.ts";

/**
 * The applications import template (Download Excel sample), for the
 * Applications page or for one student's tab.
 *
 * Four sheets:
 *
 *   - Applications, the data: a header and one greyed-out example row;
 *   - How to fill, the rules and a line per column — write-excel-file cannot
 *     attach a note to a header cell;
 *   - Programmes, every programme of every university in the catalogue with
 *     its level and rounds, to copy from: a dropdown of three thousand
 *     programmes across every university would be no help, and a programme
 *     belongs to its university, which a single list cannot say;
 *   - Lists, hidden, the values the dropdowns offer — the students, the
 *     countries, the universities, the stages, the levels and currencies.
 *
 * The dropdowns warn rather than refuse: a Super Admin's upload adds a
 * university the catalogue does not have, and a level may be what the
 * university calls it.
 */

/** Rows the dropdowns cover. A batch bigger than this should be split anyway. */
const VALIDATED_ROWS = 500;

export type ProgrammeListRow = { country: string; university: string; programme: string; level: string; rounds: string };

export function applicationImportWorkbook({
  scope,
  students = [],
  countries,
  universities,
  stages,
  levels,
  currencies,
  programmes,
}: {
  scope: AppImportScope;
  /** studentChoice() of each student the downloader can see; the Applications page's template only. */
  students?: readonly string[];
  countries: readonly string[];
  universities: readonly string[];
  stages: readonly string[];
  levels: readonly string[];
  currencies: readonly string[];
  programmes: readonly ProgrammeListRow[];
}) {
  const columns = appTemplateColumns(scope);
  const bold = { fontWeight: "bold" as const, backgroundColor: "#EFEFEF" };

  const header = columns.map((c) => ({ value: c.key, type: String, ...bold }));
  const example = columns.map((c) => {
    const value = EXAMPLE_ROW[c.key];
    const grey = { fontStyle: "italic" as const, color: "#888888" };
    if (c.key === "deadline") return { value: new Date(`${value}T00:00:00Z`), type: Date, format: "yyyy-mm-dd", ...grey };
    return { value: value || undefined, type: String, ...grey };
  });

  type Cell = { value?: string; type: typeof String; fontWeight?: "bold"; backgroundColor?: string; wrap?: boolean };
  const help: Cell[][] = [
    [{ value: "How to fill this sheet", type: String, ...bold }, { value: "", type: String, ...bold }],
    ...appGuideLines(scope).map((line) => [{ value: "", type: String }, { value: line, type: String, wrap: true }]),
    [{ value: "", type: String }, { value: "", type: String }],
    [{ value: "Column", type: String, ...bold }, { value: "What to put in it", type: String, ...bold }],
    ...appHelpRows(scope).map((r) => [
      { value: r.column, type: String, fontWeight: "bold" as const },
      { value: r.note, type: String, wrap: true },
    ]),
  ];

  const programmeSheet: Cell[][] = [
    ["country", "university", "programme", "level", "rounds"].map((h) => ({ value: h, type: String, ...bold })),
    ...programmes.map((p) => [
      { value: p.country || undefined, type: String },
      { value: p.university || undefined, type: String },
      { value: p.programme || undefined, type: String },
      { value: p.level || undefined, type: String },
      { value: p.rounds || undefined, type: String },
    ]),
  ];

  // One column per list under a title row, so a range can skip the title.
  // A list that runs out leaves its cells undefined — blank, never "null".
  const listColumns: { title: string; values: readonly string[]; letter: string }[] = [
    { title: "Students", values: students, letter: "A" },
    { title: "Countries", values: countries, letter: "B" },
    { title: "Universities", values: universities, letter: "C" },
    { title: "Stages", values: stages, letter: "D" },
    { title: "Levels", values: levels, letter: "E" },
    { title: "Currencies", values: currencies, letter: "F" },
  ];
  const lists: Cell[][] = [listColumns.map((l) => ({ value: l.title, type: String, ...bold }))];
  const depth = Math.max(...listColumns.map((l) => l.values.length));
  for (let i = 0; i < depth; i++) lists.push(listColumns.map((l) => ({ value: l.values[i], type: String })));
  const rangeOf = (title: string) => {
    const l = listColumns.find((x) => x.title === title)!;
    return listRange(APP_LIST_SHEET, l.letter, l.values.length);
  };

  const dropdowns: Dropdown[] = [
    ...(scope === "all"
      ? [
          {
            column: appColumnIndex(scope, "student"),
            range: rangeOf("Students"),
            errorTitle: "Not a student on the list",
            errorMessage: "Choose the student from the list, or write their Student ID or email.",
          },
        ]
      : []),
    {
      column: appColumnIndex(scope, "country"),
      range: rangeOf("Countries"),
      errorTitle: "Not a destination",
      errorMessage: "Choose a country from the list, or leave blank.",
    },
    {
      column: appColumnIndex(scope, "university"),
      range: rangeOf("Universities"),
      errorTitle: "Not in the catalogue",
      errorMessage: "This university is not in the catalogue. A Super Admin's upload adds it (fill in country and city); anyone else's row is not imported.",
    },
    {
      column: appColumnIndex(scope, "level"),
      range: rangeOf("Levels"),
      errorTitle: "Another level",
      errorMessage: "Not one of the usual levels — fine if it is what the university calls it.",
      errorStyle: "information" as const,
    },
    {
      column: appColumnIndex(scope, "stage"),
      range: rangeOf("Stages"),
      errorTitle: "Not a stage",
      errorMessage: "Choose a stage from the list. It must be one of the university's country's stages.",
    },
    {
      column: appColumnIndex(scope, "application_fee_currency"),
      range: rangeOf("Currencies"),
      errorTitle: "Not a currency",
      errorMessage: "Choose a currency from the list, or leave blank.",
    },
  ].map((d) => ({ ...d, fromRow: 2, toRow: VALIDATED_ROWS + 1 }));

  return {
    sheets: [
      { data: [header, example], sheet: APP_SHEET, columns: columns.map((c) => ({ width: c.width })), stickyRowsCount: 1 },
      { data: help, sheet: APP_HELP_SHEET, columns: [{ width: 26 }, { width: 120 }] },
      {
        data: programmeSheet,
        sheet: APP_PROGRAMMES_SHEET,
        columns: [{ width: 22 }, { width: 44 }, { width: 50 }, { width: 14 }, { width: 40 }],
        stickyRowsCount: 1,
      },
      { data: lists, sheet: APP_LIST_SHEET },
    ],
    options: { fontFamily: "Calibri", fontSize: 11 },
    /** Adds the dropdowns and hides the Lists sheet, which write-excel-file cannot. */
    finish: (written: Buffer) => addDropdownsAndHideSheets(written, { sheet: APP_SHEET, dropdowns, hideSheets: [APP_LIST_SHEET] }),
  };
}

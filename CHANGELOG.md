# Changelog

## Unreleased

### Added
- **Interfaces between parts** (#217): a ninth kind of type, for ports, plugs and flanges. An interface is an element that
  its part *has*, and relationships run from interface to interface. In a model it is folded into its part until
  unfolded there, so a diagram stays as small as before. A part with an interface that must be connected and is not says
  "1 open"; selected, it lists its interfaces and what fits them, and connects them. New parts come with theirs, by the
  multiplicity in the metamodel. No migration: whether a part is unfolded is kept with its place in the diagram.
  Formulas, rules, checks, sheets and balance spaces of a part read through to what its interfaces are connected to, each
  once: a charger's `sum([battery] of "charges")` adds up the buses, though *charges* runs from cable to socket.
- **Sums count quantities over any relationship** (#316): `instances` in a formula or rule is how many an element
  stands for, from the quantities on the relationships to its wholes: `sum([power] * instances of "cools")` adds up
  116 racks where the rack is drawn once. `own instances` is the formula's own element's number. Validate suggests it
  where a sum counts such an element once. Existing formulas give the same results.
- **Import can use a metamodel you have** (#58): when a file brings a metamodel that is in the workspace
  already, Symlit asks whether to use yours or add a copy, so that models imported one by one share types,
  patterns and rules. If yours differs, the message says in what. API: `POST /api/projects/import/check`,
  `?useOwnMetamodels=true` on the import.
- **Sums in the table** (#642): under the elements stands the sum of each number column over the rows shown, so
  the filter gives partial sums. Values in another unit are converted and counted; totals over other elements
  are left out, so nothing is added twice.
- **Units in rules** (#641): a rule's number can have its unit, `[suction] > 125 mmHg`, in the text and in the
  lists, and is converted to the unit of each value. A number without one, compared with values in several units,
  is named in the rules panel and by Validate instead of passing with a green tick.
- **Fault tree in the metamodel library**: faults joined by AND, OR and 2 of 3 gates down to basic events, as in a
  fault tree analysis (IEC 61025). A basic event's probability is given or follows from a failure rate with a mission
  time, proof tests or repair. Calculated are every probability, what each event contributes to the top event and
  which single failures are enough to cause it; a sheet ranks what to improve first. Validate names a gate that a
  basic event reaches by two ways, where the calculation would not be right. Events can be marked as occurred: what
  they trigger through the gates is tagged, up to the top event. It is drawn in the usual notation, with
  the gates' symbols, circles and diamonds.
- **Elements drawn as symbols**: two more shapes on the Styling tab, **Symbol** (the icon large, without a card, the
  name under it) and **Name over symbol**, so that a metamodel can bring the notation of its method.
- **A metamodel draws its relationships in its method's notation** (#680): on the Styling tab of a metamodel's
  relationship, the line is solid, dashed or dotted, each end has an arrow, triangle, diamond, circle, slash or
  nothing, and its name can be left off the lines of models, which show it when a line is pointed at or selected.
  Every model follows it, and Auto layout keeps no room for names that are not shown. The fault tree in the library
  has plain lines now. Existing relationships look as before.
- **Guided tutorials outside the app**: *Will it all fit on the trailer?* leads from an empty project to a
  model that adds up a load and reports when it is too much. The wiki page and its pictures are written by a
  browser test (`npm run guides`), so a tutorial that no longer matches the app fails CI. The same test films it
  (`npm run guides:video`).
- **A value for each entry of a list** (part of #473): a metamodel has **Lists** (Gases: H2, N2, NH3), and
  an attribute can hold a value for each entry. Formulas are written once and calculated entry by entry;
  `[flow] for "NH3"` reads one, `sum([flow])` all of them. Rules and ranges are checked for each entry.
  The table, sheets, balance spaces, curves, the timeline and CSV, Ecore and XMI exports show one for
  each entry. Stored in `projects.valueLists` (migration 0015), and carried by project files.
- **A quantity that is not counted is named** (#656): `instances` counts the quantities on compositions and aggregations.
  A ×12 on an association, as a line drawn in a model without a metamodel is, was left out without a word. The note under
  the value and Validate now say which one is left out and that a composition would count it. No value changes.
- **On and off with two levels** (#474): a Stock can switch,
  `starts off turns on when [level] < 20 turns off when [level] > 80`. It is 1 while on and 0 while
  off, keeps its state in between, and turns at exactly the moment its condition begins to hold.
- **Rows from a spreadsheet become elements** (part of #489): **Paste rows from a spreadsheet** under the table takes
  rows copied in Excel. Columns go to attributes by their headings, or as chosen; units in a heading or a cell are
  converted, and a cell that cannot be read is named and stays empty.
- **A range can leave out its bound** (#445): "below 12 g/L" does not take 12, so that neighbouring bands do not overlap.
  Stored as `minExclusive` and `maxExclusive` with the range.
- **From a Stock to its curve** (#552): a Stock that is in no balance space has a button that opens one around its
  element, over a time span in the unit of its rate. Under curves, the dialog no longer says that nothing is balanced.
- **A value for each of several, made where it is entered** (#537): the attribute's editor asks what an attribute holds,
  one value or one for each of several (months, gases), and makes the list there, also in a model without a metamodel.
  **Add another** beside the values adds an entry, and every sum follows. A formula with one value that reads such an
  attribute offers to be calculated for each. A model's own lists are in its project file, in XMI and in what the server
  calculates.
- **Ecore and XMI bring a project back whole** (#388, #311): diagrams, sheets, lists, patterns, balance spaces, and the
  ranges, formulas and metadata an element has of its own are kept as annotations that Eclipse EMF reads and saves again.
  What another tool changes in the file counts. A model exported and imported this way calculates the same values.
- **Ecore and XMI files from other tools**: models that EMF saved without ids are read with all their references (by
  position or by an ID attribute), also with several roots or a file ending of their own (`city.library`). Generic types,
  interfaces and a metamodel's own data types are understood, elements without a name are called after their title,
  and diagrams without positions are laid out.
- **Two relationships of one kind between the same two elements survive XMI** (#602): a link object is read as the
  relationship it stands for.
- **Model elements as an Excel list** (#606): **Export project** has *Model elements (Excel)*, a row for each
  element and a column for each attribute, headed with its name and unit. The elements CSV has the same columns,
  in front; ids, positions and the attributes as JSON now stand at the end. API: format `elements-xlsx`.
- **A pattern asks for a value on each insert** (#379): a word in braces, such as `{level}`, is asked for when the
  pattern is inserted and goes into names, values (`[level] = {level}`) and counts (`{apartments}` under **Repeat**).
  **Update from pattern** remembers the answers. API: `values` on instantiate, `blanks` in the pattern list.
- **Make a type of elements made by hand** (#657): **Make a type of this…** in an element's panel, or **Make a type of
  these…** under the table, makes a type with the element's attributes, in a new metamodel or one the model uses, and
  gives it to the element and the others like it. Values, looks and relationships stay, and undo takes it back.
  Columns to fill for elements without a type now also show for those added with **Add element**, which they did not.
- **Pasted rows fill the values for each entry of a list** (#665): a heading such as `content for Protein`, or `Protein`
  alone when one attribute has it, goes to that entry. Before, these columns were left out without a word.
- **Charts in a sheet** (#281): a column of a sheet can be drawn above the table, as a line or as bars, over the rows in
  their order. Columns of one unit share a chart. Saved with the sheet as an optional field (`chart`).
- **A relationship can be moved to another element** (#658): drag the end of a selected line onto it. Label, values and look
  come along, the metamodel is asked as for a new line, and other diagrams that show the relationship follow when saved
  (also when it is turned round, which left them as they were). The question before deleting a relationship names its two ends.
- **A value corrected on a type reaches its elements** (part of #317): a type can be a catalogue part, such as a chip with
  its datasheet. When a value, or its unit, changes on the type, the elements that still have the previous one take the new
  one, in every model, as formulas and ranges already do. One changed on purpose stays; its panel shows what the type
  gives and offers **Use the type's**. A value removed from the type stays on its elements.
- **lookup() takes a Text or Choice as it is entered** (#705): a risk table can have rows like `S3 ; E4 ; C3 ; D`, without
  a number beside each rating.
- **The source of a value can be read** (#692): the fields of an attribute's metadata grow with their text.
- **A list without a metamodel fills its columns** (part of #657): what one element without a type got by hand is a cell to fill
  for the others of its kind, and **Add to 5** gives it to all. While there is no metamodel, **Reference Metamodels** leads to a new one.
- **Naming an element** (#653): its panel opens with the name selected, so double-click, type, `Enter`.
- **New project asks what you want to do** (#608): neither **Metamodel** nor **Model** is chosen to start with, and each
  says what it is for, so that a list of things no longer ends up as types in a metamodel by accident.
- **Along a relationship** (part of #147): `along "feeds"` in the place of `of "feeds"` takes the elements any
  number of steps away, each once, and ends on a ring: `count(along "feeds" where [nitrate] > 50)` in a
  Related Formula, `any along incoming "feeds" has [nitrate] > 50` in a rule. Names after `along` are not
  linked, so a rename is not followed.
- **A relationship drawn the wrong way round** (#500) is turned to the direction the metamodel has, with its
  name, and Symlit says so; one it has in neither direction is said not to be allowed. **Reverse** gives a
  line the name it has in its new direction. Validate names the right direction, and lists what is wrong with
  elements and relationships before the rules that may only fail because of it.
- **Deleting a type** (#491) names the models that use it and how many of their elements. Validate then calls
  the missing type by its name instead of an id. The question no longer says that deleting cannot be undone:
  Ctrl+Z brings the element back. API: `GET /api/projects/:id/type-usage`.
- **Tables over time** (part of #222): `step([day], time in h, "price")` keeps each row of a Table until
  the next one starts, and a column's name in quotes picks one of several values, also in `lookup` and
  `interpolate`. Over a time span the value changes exactly where the table does. A value that turns with
  the time and that no Stock depends on is now added up through its own steps too.
- **Rules for the whole model** (#530): a rule written in a model applies to all its diagrams, also a rule saved
  before; one that was copied into several diagrams counts once, and deleting a diagram keeps the model's rules.
  **Move to metamodel** in the rules panel makes it a rule of a metamodel, checked in every model that uses it;
  it first names those models, or says what the metamodel lacks. API: `PATCH /api/projects/:id/model-rules`,
  `GET …/model-rules/:ruleId/destinations`, `POST …/model-rules/:ruleId/move`.
- **Relationship ends** (#98): a relationship's Derived Formula reads its two ends with `source [x]` and
  `target [x]`, as in `[share] * source [flow]`. Inside an aggregate or `where`, `link [x]` names the
  relationship's attribute where the related element has one of the same name. Validate reports a
  relationship's formula that cannot be read (#288), or whose units do not fit.
- **Balance spaces** (Bilanzraum): a boundary around elements of a model that
  adds up what crosses it. A space names its elements and the quantities it
  balances (attributes by name); every relationship with one end inside is
  read at its edge. A quantity marked as conserved must come out as it goes
  in, and Validate (editor and API) reports the difference; one that is made
  or used up inside is shown with the amount. In a diagram a space is a
  dashed frame around its elements with the balance above it; **Balance
  spaces** in the sidebar edits them beside their balance. Stored in
  `projects.balanceSpaces` (migration 0014); project files and duplicates
  carry them. API: `GET /api/projects/:id/balance-spaces`,
  `POST …/balance-spaces/preview`.
- **Stocks and time** (part of #281): an attribute can be a **Stock**, an amount that is held:
  `starts at 5000000 changes by [net flow] per s`, or `starts at steady …` for the amount
  at which nothing changes. A balance space can have a time span; its stocks are then followed over
  it, whatever else is calculated follows them, and the space shows curves. Without a span
  they are at rest. Formulas and rules can read `time in h`, `max([x] over time)` (also
  min, avg, total), `[x] at 6 h`, `[x] at start` and `time when [x] > 3`. A balance over time counts
  what the space comes to hold, and Validate checks rules and ranges over the whole span and says when
  they are first broken. Values shown elsewhere are those at the end of the span. The Unknown attribute
  of the design is not built yet.
- **Same as** (#382, part of #381): elements of a type fit the relationships and
  pattern slots of the types it is Same as, and a rule reads them by the
  attributes said to be the same. Where there is none, Validate says that the
  rule could not be checked instead of reporting a missing value.
- **A check on a requirement** (#299, #343): an attribute of the kind **Check** holds what each element that
  satisfies the requirement must keep, such as `[spacing] <= 500 m`, `[mass] <= own [limit]` or, for all of them
  together, `sum([mass] of "satisfied by") <= 120`. Validate names the requirement, its limit and the value of
  each element that breaks it, and says what a check that cannot be decided waits for. Its value (passed, failed,
  undecided) can be read by other formulas: the status in the library's Requirements metamodel (version 2) turns to
  "failed" with it, whatever a verification says. Copies made earlier keep their status formula.
- **Validate says what the rules could not look at** (#581): when an element has no value yet for a rule that
  compares it, "No issues" names the rule and those elements, with a way to them, instead of saying that
  all model rules are followed. They are not issues, and the rules hold as before.
- **A rule that adds up one value says so** (#566): for `sum([power]) > 2000`, or `of all` where nothing is
  related, the rules panel and Validate explain that this is no total over several elements, and how to get one.
  *How a rule is written* has an example of a limit for several elements together.
- **Paste** brings the relationships between the copied elements along, with
  their values (part of #466), and says how many lead elsewhere and were left out.
- `lowest()` and `highest()` read the range of a calculated value too (#457), and
  units are checked through an aggregate inside another (#459).
- **Dates and counting in formulas** (#401, #446, part of #432): `year`, `month`, `day` and
  `date(year, month, day)`, whole calendar months with `months(from, to)` and
  `addmonths(date, n)`, and `comb(n, k)` and `factorial(n)`.
- **Validate** reports a rule that compares different units (#410), a rule or
  formula that compares a list with a value that is not one of its options (#421),
  a text added to a number (#390), and an `ifempty` around `sum` or `count`,
  whose default is never used (#415).
- **The table sorts by a column** (part of #332): a click on a heading sorts the
  elements or relationships by it, a second click the other way round, a third
  as before. Empty cells come last, and rows stay where they are while a value
  is being typed.
- **A sheet's column reads the levels above in its row** (#342): `above [severity] * [likelihood]` takes the severity
  of the row's own hazard, so a cause under two hazards has a risk with each. The RPN and AP columns of the library's
  Process FMEA do so; sheets that exist keep their columns until they are changed.
- **A click on a sheet's cell opens its element** (part of #493), in the diagram that shows it. The
  sheet's answer names the diagrams (`shownIn`).
- **Rows can be added in the table** (part of #489): **Add element** under the rows, with the type chosen beside it.
  `Enter` goes to the same column of the next row, `Shift + Enter` to the one before.
- **A type's new attribute reaches the elements that exist** (#582): the table has a column for every attribute the
  types define, and a value typed there adds it to the element. **Add to 7** in the heading, or **Add to all 7** in
  the element's panel, gives it to all elements of the diagram that lack it. After **Add**, the panel's message keeps
  its place, so that a second click does not hit the bin of the attribute below.
- **The same value on several relationships** (#567): **On other relationships: + weight, kg** adds an attribute that
  others in the diagram have, with its unit, ready for the value. Elements offer what was added by hand to others.
- **What stands behind an element** (#623): an element's panel lists, under **Everything behind it**, the
  elements it leads to and those that lead to it, over any number of steps and in all diagrams. **Add as
  attribute** keeps counting them. The sheet editor and the help say how to write it in a formula.
- **Selecting several and duplicating** (#507): the first time the empty canvas is dragged, a line says to
  hold Shift to select several elements. `Ctrl/Cmd + D` duplicates the selected ones.
- **Save pattern takes the whole diagram** (part of #517) when nothing is selected, and offers it when only a
  part is. **Complete with pattern** lists all patterns when the element fits no slot, to insert a copy beside it.
- **Duplicate an attribute** (part of #537), with its formula, unit and range; the copy only needs its name.
- **A name for each copy of a pattern** (#517): **Save pattern** asks what the one you drew is called, puts that
  name on its parts and asks every inserted copy for its own. `{name}` need not be written by hand any more, an
  update keeps the first copy's name, and a pattern says when a part added later lacks it.
- **Saving a pattern** (part of #517) says where the pattern is.
- The library's Requirements metamodel has a sheet **Requirements** (#553): one row per system requirement,
  with what satisfies it, also when no stakeholder need leads to it.
- **More units** (#324, #325, #365, #404, #437): money with prefixes and words
  (k€, Mio. €, bn $), mol, Wp, cal, and the units of building physics
  (W/m²K, kKh). K, °C and °F convert with their zero points in unit checks:
  a Celsius value where kelvins are meant is reported with what to add.
- **Ranges** (#308, #309, #353): a range can be given to a calculated
  attribute too, ranges on relationships are checked, and a range changed on a
  type reaches the elements that had the type's. An element with a range of its
  own keeps it; its panel says so and offers the type's.
- **`divisor` in Related Formulas** (#395): finds the number to divide related
  elements' values by so that their rounded quotients add up to a total, such as
  the divisor of a seat allocation:
  `divisor([votes] of "contests", 630, "sainte-lague")`, or `"dhondt"`.
- **Metamodel library**: verified metamodels every user can copy and own,
  under **Library** on the project list and from the New project dialog:
  PPR (product, process, resource), Requirements and Process FMEA. Each
  lists its types, relationships and rules; a copy is an ordinary metamodel
  of the user's (with its rules, and optionally an example model built on
  it) that records the library entry as its template and is never changed
  by later versions. API: `GET /api/metamodel-library`,
  `POST /api/metamodel-library/:libraryId/copies`. The entries are written by
  `script/library/build.ts`; `server/metamodel-library.test.ts` validates
  each with its example and checks its calculations.
- **Sheets:** a metamodel (or a model) can define tables such as an FMEA
  form. A sheet has a spine of types joined by relationships (Process step,
  Failure mode, Cause, Action) with one row per end of it and the levels
  above merged; what lies beside the spine (effects, controls) is a column
  written as a formula (`list([name] of "leads to")`), and a column can read the relationship
  that leads to its element. A level can be ordered by a value. **Sheets** in the
  sidebar shows them filled in over all diagrams of the model, lets the
  definition be edited beside the table, and downloads the table as Excel
  (`.xlsx`, written by Symlit's own small writer, `server/services/xlsx.ts`,
  without a spreadsheet library). Stored in `projects.sheets`; project files, duplicates and
  backups carry them. API: `GET /api/projects/:id/sheets`,
  `…/sheets/:sheetId`, `…/sheets/:sheetId/xlsx`, `POST …/sheets/preview`.
- Sheets of the library's **Requirements** metamodel: fulfilment by need and
  allocation by element, shown in its example for a cargo e-bike.
- The library's **Process FMEA**: a metamodel that calculates severity, detection
  and the RPN, with rules for a high RPN without an action, its FMEA sheet,
  and a cover assembly analysed with it. A cause also gets its action
  priority (H, M, L) from an AP table over severity, occurrence and
  detection, shown as the sheet's AP column.
- **Lookup tables in formulas** (#222): an attribute of the kind Table holds
  rows as text; `lookup([table], a, b, …)` gives the next column of the
  first row whose cells match (a number, a range `9..10`, `>= 7`, a text,
  `*`), and `interpolate([table], x)` or `(…, x, y)` reads a curve or a grid
  between its points.
- Hosted edition (`SYMLIT_AUTH`): `browser` gives every browser its own workspace
  on the server with no login (a signed cookie, 30 days after the last visit,
  renewed on use); `oidc` signs people in through OpenID Connect (Auth0,
  Keycloak, Google, a university's SSO), `replit` through Replit's sign-in, with
  `SYMLIT_ALLOWED_EMAILS` to limit who may. Each person sees only their own
  projects. A `.replit` file deploys Symlit on Replit Autoscale; see the new
  Hosting page. The project list shows the version, the licence (AGPL-3.0) and a
  "Source code" link (`SYMLIT_SOURCE_URL`). `server/auth-provider.ts` can still
  return a sign-in of one's own.
- Public share links (hosted edition): **Public link** in a project's settings
  gives a link `/s/…` that anyone can open without a workspace. It shows the
  project's name, description, metamodels and diagrams, and **Open a copy**
  copies it (with its metamodels and patterns) into the visitor's own
  workspace, made on the way when the browser has none. Nothing can be changed
  through a link; turning it off ends it. Exported files no longer carry the
  link. Stored as `share_token` on the project (migration 0012).
- Share links show the diagrams live: a click on a diagram on the link's page
  opens it view-only, drawn as in the editor (types, styles and symbols of its
  metamodels), with each element's values on click and a Table of all of them,
  calculated values included. It follows the owner's changes (every 30 s).
  Through the link the server serves only the shared project and the
  metamodels it builds on, and only what the view reads.
- Attributes: a Number can carry a **range**, its lowest and highest value,
  beside the value itself (a battery of 400 to 750 Wh). Set with the arrows
  button beside the attribute, on a type as the default for new elements or
  on an element; either bound may stay empty. Formulas and rules keep using
  the value. The panel and the table show the range, and Validate (also the
  API's) reports a value outside it or a range that runs backwards. Stored
  as `range: { min, max }` on the attribute; older files read as before.
  `lowest([x])` and `highest([x])` read the bounds in formulas and rules,
  also of related elements in an aggregate, for a best or worst case; a
  bound not set leaves the result not calculated yet.
- Metamodels: a formula or unit changed on a type's calculated attribute now
  reaches the elements made from it. Saving the type updates every element
  whose formula (or unit) is still the type's previous one, in every model,
  and recalculates their values; the save message says how many. An element
  whose formula differs was changed on purpose and keeps it: its editor says
  it is calculated differently from its type and offers **Use the type's**.
  An element without an attribute the new formula reads keeps its formula
  until it has that attribute. (#280)
- Related Formulas: `list([name] of "crewed by")` and `only([name] of
  "at berth")` read the related elements' names (also `[type]` and
  `[description]`), so a name no longer has to be copied into a text
  attribute. `name of "…"` without brackets reads the same. (#189)
- Metamodels: a type's attribute can be marked **Unique within the type**
  (part numbers, race numbers, station codes). Validate (also the API's)
  reports elements of the type and its specializations that share a value,
  in all diagrams. Stored as `unique: true` on the attribute; older files
  read as before. (#190)
- Project list: **Back up all** downloads every project of the workspace as
  one file (each project once, with the metamodels it builds on), and
  **Import** restores such a backup as new projects. (#84)
- Metamodels: **Build on metamodels** in a metamodel's editor header chooses
  the metamodels it builds on, as a model chooses its metamodels; before, only
  a template or an imported file could set it. One that already builds on it
  (also further down) is not offered, and the server refuses such a circle.
  (#100)
- Timeline: looking back, a click on an element shows its values as they
  were, and **Table** lists every element with its values. Calculated values
  are worked out for that point over every diagram of then, so an earlier
  state can be read without restoring it. (#200)
- Attribute metadata (#54): a small tag button beside each attribute (of an
  element, a type or a relationship) opens its metadata: Source, Author,
  Domain, and fields of one's own. Stored with the attribute as key/value
  texts (`metadata`), so it travels in the project file; the button is
  highlighted and its tooltip lists the entries when there are any.
- Formulas calculate units (#56): a Derived or Related Formula works out the
  unit of its result from what it reads (kW × h gives kW·h), shown in the
  editor when the attribute has no unit of its own. The editor and Validate
  warn where units do not fit: kg + m, MWh + kWh, values of related elements
  in different units, a comparison with `own [...]` in another unit, and a
  result in another unit than the attribute's with no conversion (or the
  factor turned round). Unknown unit words ("doses") count as quantities of
  their own. Warnings only; values are unchanged. On the 11 modelling-run
  models it reports one mismatch (people added to doses).
- Relationships: a number attribute named `quantity` on a relationship shows
  on its line as "×165", so one Turbine element linked with quantity 165
  stands for all 165. Roll-ups multiply by it
  (`sum([quantity] * [rated power] of "consists of")`) and
  `sum([quantity] of "consists of")` counts them. (part of #49)
- Related Formulas: `share(sum([duration]) <= 240 along "followed by" by
  [share])` follows a relationship from an element to where it ends and gives
  the percentage of routes whose total meets the comparison, each route
  counting with its branches' shares (or all the same without `by`). It
  answers what a mean cannot, such as "82 % within four hours". The editor
  lists the routes and marks those that fail; a loop that a share of the
  routes takes is followed until it no longer counts. Validate names an
  element whose branches' shares add up to neither 100 nor 1. (#209)
- Related Formulas: `list([country] of "made by")` gives the related
  elements' different values (also texts) comma-separated, and `only(...)`
  their one shared value; when they differ it stays empty and Validate names
  the values. (#182)
- Formulas: `sin`, `cos`, `tan`, `asin`, `acos`, `atan(x)` / `atan(y, x)`
  (radians), `rad(degrees)` and `deg(radians)`, `pi`, and `today()`. A date
  in quotes calculates as a date: `("2026-12-13" - [launch date]) / 365.25`.
  (#175)
- Auto layout (named Magic layout in earlier builds): one click arranges a diagram
  so that it reads well. Relationships run in horizontal and vertical lines
  only, around the elements, and attach to the side that faces where they go;
  several on one side are spread out, and labels get a place of their own.
  Many like elements on the same elements (165 turbines of a wind farm, the
  stations of a metro line) become a grid with one trunk line per row instead
  of a fan of lines (#49), and elements that hang on one element alone are
  listed below it. The flow direction is the one that gives the better
  picture. Also without the editor: `POST /api/views/:id/layout` lays out a
  stored diagram and saves it. Moving an element afterwards redraws its
  relationships the ordinary way.
  In a model with Behaviors or Events, Auto layout follows the flow: steps
  and the objects they hand on run left to right in flow order, the other
  relationships run the same way, and parts of the diagram the flow does not
  reach are placed below it.
  Busy diagrams read better: four or more relationships of one kind on one
  element (a brewery operating fourteen vessels, a phone containing thirteen
  materials) run as one bus with its label shown once, the steps of several
  flows (one batch each) stay in lanes, long diagrams are no longer cut into
  rows joined by lines round the picture, and labels of lines that arrive side
  by side get room of their own (#152). A relationship from an element to
  itself is a loop beside it with a readable label (#166).
- Custom symbols: upload an SVG or PNG in the icon picker (Styling) and use
  it as the icon of a type or element. Symbols belong to the project; a
  model also shows the symbols of its metamodels. A symbol is drawn in the
  element's colour or keeps its own colours, and can be renamed and deleted
  in the picker. They are part of the project file and the Ecore export.
- The icon picker searches all Lucide icons (about 1,500) instead of offering
  67. The full set is fetched on first use, so the editor starts as fast as
  before. Icon names in imported files that were shown as the cube because
  they were not in the short list are now drawn (#57).
- A metamodel's purpose, kinds and relationship types can be changed after
  creating it: Edit on its card in the project list shows the same choices as
  the create dialog, which promised this. Nothing already drawn is removed;
  only what the Add elements tab offers changes. (#101)
- A formula can give a text or a date. `if()` can choose between texts
  (`if([hardness] < 8.4, "soft", "hard")`), so a class that follows from a
  calculated value no longer needs number codes (#168). A date plus or minus
  days is a date (`[brew date] + [lead time] / 24`), shown, stored and
  exported as a date instead of a day count, and rules such as
  `[ready date] < "2027-03-01"` compare it as a date; they were always false
  before. `min`, `max` and `avg` of dates are a date too (#165).
- `ifempty(x, default)` gives a default where a formula's value is not
  calculated yet: an input without a value, or `max`, `min` or `avg` over no
  related elements. The first step of a chain can now start at 0 with
  `ifempty(max([end] of incoming "followed by"), 0)`, without a helper
  attribute. A mistake in `x` still shows. (#163)
- Formulas can raise to a power and use exponentials and logarithms: `^`
  (`1.4922 * [MCU] ^ 0.6859`), `pow(x, y)`, `exp(x)`, `ln(x)` and `log(x)` or
  `log(x, base)`. `^` is read from the right and before a minus sign, as in
  mathematics (`-2 ^ 2` is -4). (#164)
- Formulas can choose a value by a condition: `if([shape] = "ring", 1, 2)`.
  The condition is written as after `where` and is about the element itself,
  so List, Yes/No and Multiselect values can now enter a calculation; only
  the value taken is calculated. `count([zones])` counts the options chosen
  in a Multiselect attribute (#148).
- A relationship can be shown in several diagrams as one relationship. Showing
  an element offers its relationships from other diagrams to elements already
  there, and a "+N hidden" badge marks the ones not shown yet. Changing a
  shown relationship's name or values changes it in every diagram, and
  formulas, rules, multiplicity, the relationships CSV and the Ecore export
  count it once. (#130)
- Pattern options can now set values and counts: an element of a pattern can
  say which attribute values it gets for each option ("Values by option",
  e.g. `[mass] = 119 if "12 modules"`) and how often it is copied ("Repeat",
  e.g. `12 if "12 modules"; 8`). A badge shows the repeat. (#134)
- Modeling timeline: along the bottom of a project, every saved change is a
  step, for all its diagrams. Move the marker back to see a diagram as it was
  after any step (read-only), and restore the project to that point; a
  restore is a step itself, so it can be undone. A deleted diagram comes back
  by restoring to before its deletion.
- Sessions on the timeline: one per stretch of work. A new session
  starts after a break of 30 minutes, or when you start and name one.
- A session can be started at an earlier step: look back at the step and choose
  **Start a session here**. The session after it can be made to begin there instead.
- Domain groups on the timeline: phases such as Conceptual and Mechanical.
  Starting a phase ends the one before; a phase can begin at an earlier step,
  and be renamed, recoloured, ended or removed.
- **Measure** kind: an eighth built-in kind (Gauge icon) for quantities that are first-class
  elements rather than attributes, e.g. cost, performance parameters or key performance
  indicators. It is in the palette, the type picker, setup, validation, the AI assistant and the
  Ecore/XMI export like the other kinds.
- Pattern libraries are written in the metamodel: **New pattern** (the + next to *Patterns*) creates
  an empty pattern that opens as a model of the metamodel, with its types offered as elements.
  Models that use the metamodel insert from it as before. In models, New pattern works the same way.
- `POST /api/projects/:id/validate` validates a whole model: every diagram, each issue
  once, and loops of formulas once over all elements (#132, #61).
- `own [attribute]` in a rule's `where`/`has` or a Related Formula's `where` compares a related
  element's value with the element's own: `any of "includes" has [voltage rating] < own [max voltage]`
  (#135).
- `{name}` in a pattern element's name or description is asked for on insert and filled in
  ("Screwing {name}" becomes "Screwing Housing").
- The pattern list shows each pattern's elements on hover and gets a search box once it is long.
- **Slots:** a pattern element can be marked as a slot ("usually there already"). Drag a pattern
  onto an element and that element takes the slot it fits (its type or a specialization); the
  pattern's relationships end at it and its empty values are filled. **Complete with pattern**
  (toolbar) does the same for a selected element. A dialog asks for the other slots and the name.
- **Update from pattern** (toolbar): copies of a pattern take over what changed in it since they
  were inserted, after a review. Changes made only in the pattern are ticked; where the copy was
  changed too, its own content wins unless ticked. New elements are added next to the copy,
  removed ones offered for removal. Declined changes are not offered again; **Detach** cuts copies
  loose from their pattern. Layout is never touched.
- **Companions:** a metamodel type can name patterns its elements bring along ("Brings along" in
  the type's panel), such as a PLC's security requirements or a process's failure modes, and the
  diagram they go into. In a model, the element's panel offers **Add …**; the content lands in
  that concern diagram (created when missing) with the element placed there too.
- **Options in patterns:** mark pattern elements as options (mandatory, optional, alternative,
  or) and connect them into a small feature model right in the pattern, with "requires" and
  "excludes" between them. Give other elements and relationships a condition such as
  `Welding and not Manual`. Inserting asks which options to take and copies only that branch;
  choices the options don't allow are refused.
- **Shared pattern elements:** mark a pattern element as shared (for example a standard
  requirement) and a model holds it once; later inserts link to it instead of copying it.
- **Same as** also pairs relationships: its editor lists each concept's
  relationships (its own and inherited ones, also those defined in the other
  metamodel), outgoing first, then incoming, and pairs them as "same" or
  "similar". "Suggest pairs" matches outgoing with outgoing, then incoming with
  incoming, where the other ends are the same concept, then inverses and equal
  names; it never guesses between several candidates. A pair that does not
  line up says why (other ends not the same concept, opposite direction,
  another relationship type). Both concepts list the pairs; copies, project
  files and Ecore keep them (`GET /api/nodes/:nodeId/relationships`).

- Ecore and XMI export: a metamodel exports as an Ecore model (EMOF, for Eclipse EMF and other
  MOF tools), a model as XMI whose elements are instances of it. Symlit's own concepts (kinds,
  style, formulas, rules, Same as) are kept as annotations. `npm run check:ecore` validates the
  export with EMF.
- Ecore and XMI import: Import on the project list reads Ecore files (as metamodels) and XMI
  files (as models, using the metamodel the workspace has). Exported files come back unchanged,
  also after Eclipse EMF has saved them.
- Abstract types: models use the types that specialize them; Validate reports elements typed by one.
- Role names for the two ends of a relationship between types.
- **Same as** relationship type for metamodels: says that two concepts, usually
  from metamodels that grew up independently, mean the same thing. It has no
  direction and is offered in every metamodel, whatever its setup. Its editor
  pairs the two concepts' attributes as "same" or "similar" (with a note), by
  hand or by name. Both concepts list it in their panel, also when the
  relationship is drawn in another metamodel that shows the concept as a
  reference (`GET /api/nodes/:nodeId/equivalents`). Like Generalization, it is
  about types: formulas, rules, validation and relationship suggestions in
  models leave it out.

### Removed
- **Session groups and moving single steps on the timeline** (#580): a domain phase takes any name and spans several
  sessions, and a session can now be started at an earlier step. Sessions that were in a group keep its name in front
  of their own ("Workshop week: Design review", migration 0016). API: `/timeline/session-groups` and
  `/timeline/move-steps` are gone; `fromStepId` on `POST /timeline/sessions` and `PATCH /timeline/groups/:groupId` is new.
- **From a template** in New project, with its three templates (#514): Process FMEA, Requirements fulfilment and
  Requirements baseline. The **library** is the one place for ready-made metamodels, and has all they had: its
  Process FMEA (version 2) the FMEA form and the action priority, its Requirements (version 3) the three sheets
  beside the checks. The worked examples come along when *Also create the example model* is ticked. Projects made
  from a template stay as they are. API: `/api/project-templates` is gone; use `/api/metamodel-library`.
- **The Demo Project and the template System context** (#603): Validate marked every element and relationship in both,
  and the start screen and the tutorials show more. A new workspace starts empty; projects that exist stay as they
  are. The setting `SYMLIT_SEED_DEMO` is gone and ignored where it is still set.
- Flow mode: playing a diagram's behaviour (the Flow button, start and end
  marks, the run's times on the elements), the *Flow diagram* setting of a
  diagram and Validate's flow checks. Symlit calculates over a model's
  structure and leaves playing it out to a simulation tool; processes are
  ordinary diagrams, with Related Formulas such as `share` over their steps.
  A project file that still carries the setting imports as before, without
  it.
- A relationship's flow type (Object, Behavior or Information flow), the
  switch for associations in the relationship panel: since flow mode it
  was stored but drawn and checked nowhere. Saving or importing drops it
  (older project files import as before), and the relationships CSV no
  longer has the `flow_type` column. Ecore and XMI exports never carried it.

### Changed
- **The diagram saves itself** (#90, #75): the **Save** button, the setting *Save automatically* and the question on leaving are gone.
  Saving runs in the background a moment after each change, and at once on leaving, with `Ctrl/Cmd + S`, and before a sheet, a balance or an
  export reads the model. The top right shows how it stands; **Not saved** comes with **Try again**. Going back to a tab shows
  what another one saved, so two tabs taking turns no longer ask which version to keep. The tutorials have no Save steps any more.
- **Rules in large models**: when a model has more rules and comparisons than can be calculated, Validate says that
  the rules were not checked for every element. Before, those rules were left out without a word. Validate also
  answers sooner for such models, and the unit hints for rules take less work.
- **A type is what a metamodel defines, everything built in is a kind** (#654): the panels ask for the *Kind* of a type, an
  attribute and a relationship, as the wiki and the tables already say, and *Type* is only an element's type. Validate
  says element and relationship where it said node and edge. Only texts change; files and the API stay as they are.
- **Node.js 24** runs the Docker image, Replit and CI; Symlit now needs Node.js 22.12 or newer. Version 20 has had no
  security fixes since April 2026 (#638). To update on your own machine: install Node.js 24, then run `npm ci`.
- **Hosting**: requests to the AI assistant are limited to 20 per address and hour (`SYMLIT_AI_REQUESTS_PER_HOUR`),
  and an IPv6 network counts as one address. What a request holds is read once its user is known; compressed
  requests are not accepted. Every answer has `X-Content-Type-Options`, API answers also `Cache-Control`, and
  the local edition's pages are not shown inside other sites. The development server goes on after an error.
- **The relationship panel asks only what counts** (#565): in a model, **Relationship** lists the relationships the
  metamodel has between the two elements, and picking one gives the line its name, kind and attributes. Typing its
  name does too. The kind and the Multiplicity tab, which a model does not decide, are gone there, as are the button on
  the line that switched the kind and the kind's list in the table. Without a metamodel the kind is chosen as before.
  **Styling** has colour and thickness, and a model's line follows the ones of its relationship in the metamodel until
  it is given its own. Line style, arrow heads, path type and animation are no longer offered; lines that have
  them keep them until **Remove** in the panel. **Straighten relationship** also works on a line that Auto layout drew.
- **An element's panel asks only what the model decides** (#640): in a model, an attribute that comes from the type keeps
  its name, kind, description and options, and is not duplicated or deleted on one element. Its row has two buttons
  instead of five; the range is in the attribute's window. Value, unit, range, metadata and a formula of its own stay the
  element's, and so does the choice between a number entered and one calculated, which the panel now points out with
  **Use the type's**. Attributes added to an element by hand are edited as before, and so are those that already
  have another name or kind than the type's. A type's changed options and descriptions now reach the elements that
  still have the former ones.
- **One word for each thing** (#550): the interface says element, relationship, diagram, model and tag, as the wiki
  and the tutorials do. View, node, edge, object (for any element), instance, descriptor and "Unmapped" are gone.
  In Model rules the lists for a model are headed *Types* and *Elements in this diagram*, and Validate names a
  *Model rule* or a *Metamodel rule*. The attribute kinds *List* and *Table* are called **Choice** and **Lookup table**.
  Screen readers hear a relationship by its label and the names of its ends. Only words change: models, files,
  formulas and the API's paths and fields stay as they are.
- **Update from pattern** compares each value on its own (#527): a copy adapted in one value takes over
  the pattern's changes to others and keeps its own. Only a value changed in both is a conflict, listed
  by itself with both values. Copies inserted before this are compared as a whole until their next update.
- **The elements a pattern is saved from follow it** (#536): the Save pattern dialog has a tick, on at first,
  that makes them the pattern's first copy, so **Update from pattern** offers them its changes too. Before,
  the unit drawn first stayed behind without a word. Patterns saved before this are not linked. API:
  `POST /api/projects/:id/patterns` answers with `origins`.
- Derived Formulas are calculated in the editor by the same calculator as
  everywhere else (the panel, the table and new elements from a type had
  their own). A loop of Derived Formulas that settles now shows its value in
  the panel, as Validate and exports already calculated it, and messages are
  the same in both places: `"capacity" of this element holds "78 Ah", which
  is not a number.` (#269)
- **A metamodel's table speaks of types** (#608): it says that its rows are kinds of things and that the things
  themselves go into a model, and leads to a new model of the metamodel. The dash in an empty cell says why there
  is nothing to fill in.
- **One layout button** (#513): **Auto layout** now does what the wand (Magic layout) did, and the wand is
  gone. Lines run around elements and a diagram drawn from left to right no longer becomes one long row.
  Rows arranged by hand are not kept. The button shows while it is working, and the timeline records a
  layout as one step, with the lines it redrew.
- **Empty values in formulas** (#279, #372): when there are related elements
  and one of them has no value to take, or a `where` cannot be decided for it,
  the result stays empty and names the element and attribute, instead of
  `ifempty` giving its default. Some values that showed 0 become empty with a
  reason; `sum(ifempty([x], 0) of "…")` gives a default per element. `[x] is
  set` is no for a value there is nothing for (the end of a chain).
- `lowest([x])` and `highest([x])` of a value without a range give the value (#389).
- Adding two dates, or multiplying one, is a mistake instead of a number of
  days since 1970 (#430).
- Fewer dependencies: `framer-motion`, `react-hook-form`, `@hookform/resolvers`,
  `date-fns`, `drizzle-zod`, `@tailwindcss/vite` and `@tailwindcss/typography`
  are gone (70 packages in the lockfile, among them an unused native SQLite
  driver). The start page loads about 110 kB less JavaScript. Times such as
  "Edited 2 hours ago" no longer say "about".
- Starting out: **New project** is one small dialog (Metamodel, Model or From
  a template, then the name) instead of two steps with a purpose to pick. A
  new metamodel offers every kind and relationship type; narrowing them, with
  presets, is folded away and also under Edit. While there is nothing to
  continue, the project list leads with the first tutorial beside the ways to
  start a project; the other tutorials are compact, and follow the projects
  once there are some. Search, sorting and Back up all appear with the first
  project. An empty diagram says how to begin. Project cards and the filter
  say **Model** where they said Instance.
- Formulas, conditions and model rules are one language now. What you can
  write after `where`, after `has`, in `if(…)` and in a rule is the same
  everywhere, read by one reader and calculated by one calculator
  (`shared/expression.ts`; decision record
  `docs/decisions/expression-language.md`). Existing formulas and rules
  calculate as before. What one place read and another refused now reads in
  every place:
  - both sides of a comparison calculate, also after `where`, `has` and in
    `if(…)`: `if([measured] >= [target], 1, 0)`, `count(of "stops at" where
    [level] - own [base level] > 3)`,
    `if(count(of "made by" where [country] = "China") > 0, [CO2], 0)`
    (#181, #183, #216);
  - `own [x]` stands on either side of a comparison and inside what an
    aggregate adds up, also inside `if(…)`:
    `sum(if([level] < own [top level], 1, 0) of "stops at")`. Such a sum gave
    0 before (#287);
  - a Yes/No attribute alone is a condition (`if([refrigerated], 4, 20)`,
    `for Vaccine where [refrigerated] and [temperature] < 8`), and `not`
    works wherever a condition stands (#272);
  - `name`, `type` and `description` are values like any other:
    `count(of "same as" where name = own name)`, `list(name of "at berth")`
    (#271);
  - an aggregate can stand inside another and takes its step on each related
    element: `sum(count(of "contains") of "consists of")`. A path written as
    `of … of …` is still refused and says how to write it;
  - `lowest([x])`, `highest([x])` and `count([x])` read in rules and after
    `where` as they do in a formula (#180).
  Messages for a mistake changed with it: a bare word says
  `"mass": attributes go in square brackets ([mass]), texts in quotes
  ("mass").`, an unfinished formula says after what something is missing.
- Exporting a model includes its metamodels by default, in the export dialog
  and in the API, so a default export can be imported again (#71).
- License changed from Apache-2.0 to AGPL-3.0-only. v0.1.0 and earlier remain
  available under Apache-2.0.

### Fixed
- **A metamodel's rules are not checked on its own types** (#678): Validate in a metamodel reported rules that its
  types "broke", though a type has no values and no relationships of its own. The rules are checked in the models that
  use the metamodel; in the metamodel, Validate names only a rule that looks at a type, an attribute (inherited ones
  count) or a relationship that does not exist. Types no longer carry the rules' tags and warnings either.
- **Large diagrams and files**: Symlit goes on answering while it lays out a diagram. A layout that takes longer than
  10 seconds is given up with a message, and an import leaves such a diagram in rows. Ecore and XMI files with many
  copies of one relationship are read sooner. Files with very long names repeated very often, patterns whose copies
  hold more than 12 million characters, and reviews of very many copies of a pattern are refused with a message.
- Updating a diagram takes its own fields only, and an update without any is answered with the diagram as it is.
- **Validate no longer asks "Is a name misspelt?" where a `where` leaves out every related element** (#690), and no longer
  marks that element red. A name that nothing has is still reported.
- **Imported elements get the attributes their type inherits from a type of another metamodel** (#684). Before, only what
  was inherited within one metamodel arrived.
- **A model from another tool's Ecore and XMI files goes back to that tool** (#655): exports keep the package's namespace and
  prefix, its names, the data types of its numbers (`EInt`), its options as written, and give no name to elements whose
  class has none. Before, the XMI file named a metamodel that only Symlit knew. This holds for files imported from now on.
  Also, EMF could not read a model with a relationship that has several elements at both of its ends.
- **How much a model may calculate** has a limit, far above the largest models built so far. Beyond it Validate
  says which formula takes too much. A pattern makes at most 10,000 elements and 10,000 relationships by repeating,
  a unit has at most 300 characters, and a very long name gets no "did you mean". Many connected Stocks over time
  can reach the limit: 50 tanks in a row over 24 steps are calculated, 100 are not.
- **The AI assistant no longer drops a whole proposal for one bad item** (#386): it is offered only what the metamodel
  has switched on, and an item that does not fit is marked in the review. It also works in a metamodel that offers no
  kind of relationship, and says when its key is wrong or a proposal was cut off.
- **Lists of elements as CSV or Excel** have at most a million cells; a larger one says to export fewer diagrams or JSON.
  Validate also answers sooner in large models where many names are not found.
- Typing a label for a relationship no longer makes its line paler (#519). Lines that got the paler grey that way are
  drawn in the usual colour again.
- An element from a project file or the API that has a colour or icon of its own, and does not say whether it matches its
  type, keeps them when it is renamed or edited in the panel or the table. It took its type's look.
- **The AI assistant counts what it adds**: a relationship is only selected while both its elements are, and the
  row says which one is missing. What is drawn while a proposal is being added stays.
- **Large imports are read faster**, Ecore files with many references above all. One that needs more than an
  import can take says so: the attributes that elements get from their type count towards a project's 12 MB.
- **A limit keeps its unit** (#621): when the unit of an attribute with a range changes, the bounds stay in the unit
  they were given in and the value is converted to compare it. A type's limit of 125 mmHg no longer reads as
  125 kPa on an element given in kPa, and Validate names elements where that happened before. `lowest()` and
  `highest()` give the bound in the attribute's unit.
- **Icons and symbols as chosen**: the menu at the end of a drawn line shows each type's own icon or symbol instead of a
  box; text on a solid fill stays readable when the element breaks a rule; an uploaded SVG in black and one more colour
  keeps both, and one too long to keep as a drawing is no longer blurred when it says it is small.
- **A relationship that nothing here has** (#622): a rule or a sheet's column that names one finds nothing, and now
  says so, in Validate, under the rule while it is written, and above the sheet. Where the relationships have no
  label, the message names what takes them: `of all outgoing`.
- **Small things from the user tests**:
  - Canvas: new elements leave room for a line between them, stay in sight and keep clear of balance spaces (#495, #568);
    a diagram opens below the toolbar (#494); Ctrl+A selects all elements (#502); a line let go on empty canvas
    offers a new element without a rest (#518), which is an ordinary Object (#538); a line let go on a card takes a
    side it reaches without running behind other cards (#587).
  - Table: a relationship without a label shows an empty field, not an id (#501); it says that it shows one diagram of
    the model and stays open in the next (#539); the help is there too and begins with the words Symlit uses (#610).
  - Validate: messages show names, not ids (#625); the all-clear stays beside a "Saved" (#504); the list says when it is
    out of date and does not cover the element it leads to (#584). A requirement's panel says why its check failed,
    with the unit of a total (#585).
  - Values and units: `1000 kg` can be typed into a number (#570), Enter in a value applies (#569), `m3` finds m³ (#555),
    a Stock's rate without a unit gives no warning (#556), and a curve shows 0 for what calculating leaves of it (#557).
  - Rules, patterns, sheets: a new rule is scrolled to (#558), its line wraps (#571), examples fit a model without a metamodel
    (#624), and a metamodel's rules are saved with a message about its models (#583); the pattern list counts anew after a save (#540),
    **Update from pattern** names the elements of each copy (#586); a sheet can put the largest first (#626).
- **Colours and symbols from a file**: a relationship is drawn in a plain colour (a name, `#rrggbb`, `rgb()`,
  `hsl()`), else in the default one. A symbol with more than 20,000 shapes, repeated ones included, shows the box.
- **A forgotten value in a balance** (#605): relationships that cross the edge of a balance space without the
  attribute it balances are named beside the balance and in Validate's message when it is off, so that a line
  without a weight is not taken for a loss.
- **Many Stocks over time** (part of #593): calculated again is only what depends on the amount that changed. A
  model with 45 Stocks is followed over a day in about a quarter of the time, with the same results.
  The editor no longer calculates the model again to open a panel, for each formula of an element, or after
  Apply when nothing but the results is new, and it waits for the metamodels before it calculates the first time.
- **Session cookies name their user** as well as the id. Browser workspaces are kept; people who sign in do so
  once more after the update. Give each database its own `SYMLIT_SESSION_SECRET`.
- **`divisor` with very large numbers** gives a result or a message: totals go up to 1e15.
- **One reading of API paths**: the server reads an API address the same way in every step, and as it is
  written (`/api/Projects` is not `/api/projects`). A metamodel's renamed relationships and changed formulas,
  units and ranges are carried into its owner's models.
- `lookup` and `step` take a calculated value as it is shown, as a comparison does (#497): 0.7 + 0.1 is in a
  row for `>= 0.8`. Rounding inside the calculation made it miss the row and gave another one's value.
- `starts at steady` finds the state when an amount passes 0 on the way there, and a unit can have a power
  that is not whole (`bar^0.5`, as rate constants have).
- **Deleting another diagram keeps the open one open** (#551). It was closed before, and its unsaved changes were
  lost without a question.
- **Loops are solved as equations** (#441, #439): the values that go round a
  loop are solved together (Newton's method with a measured Jacobian), and
  only when that does not arrive by rounds as before. A loop whose values
  depend on each other (a conversion that depends on the inerts going round)
  now gets its value; before, it settled and was then refused. A recycle
  with any purge takes a few steps and is exact to the last digit. A loop
  that cannot have a value is refused with the reason, worked out once and
  given to every attribute of the loop (before: retried per attribute, with
  a different message on some).
- **Models made from the templates and the library know their metamodel's relationships**: a formula of a type that
  names a relationship counted 0 in them, and a relationship renamed in the metamodel kept its old name there.
  Projects made earlier are put right when Symlit starts.
- **A duplicated model keeps following the patterns of its metamodel.** What had been inserted from them was
  taken for ordinary elements in the copy, so a changed pattern offered no update there.
- **Restoring a metamodel reaches its models**, as saving it does: elements take back the type's formula, unit
  or range, and relationships their name. They kept the later ones, and later changes of the type passed them by.
- **A project over about 16 MB no longer stops the embedded database** (#529): opening its graph, Validate, an export
  or the timeline failed, and so did every request after it until a restart. Such a project is now read in steps. A
  single change of more than 12 MB, such as restoring a very large project to its start, is refused with a message.
- **A sheet says what it leaves out** (#515): a requirement that no stakeholder need leads to, or that no
  system element satisfies, has no row. It is now named above the table, and under it in the Excel file.
- **Share links**: a copy is made when *Open a copy* was pressed in that tab. Shared pages ask search engines
  not to list them, and the server's log leaves out the token of a link.
- **Eight things that misled people** (found by playing people's goals through the interface, see
  `scenarios/`):
  - A number field takes `3,2` as 3.2 instead of 32 (#483). What can mean two numbers (`1,200`) is asked
    about, and several pasted spreadsheet cells fill the entries of a list or are refused, never joined.
  - In the unit picker, Enter takes the unit that was typed: `kW` is no longer kWh (#484).
  - The balance spaces dialog follows a saved change, and says when the diagram has unsaved ones (#485).
  - Validate says that it checked the open diagram and names the other diagrams that have issues (#486).
    New: `GET /api/projects/:id/diagram-issues`.
  - In a model without a metamodel, relationships between the built-in types are allowed (#487).
  - Table attributes are no longer reported as an unknown kind (#488).
  - The rules of Requirements and Process FMEA are in their metamodels, so they
    hold in new diagrams too (#498). Projects made from them earlier keep their rules as they are.
  - Reversing a relationship turns its arrowhead with it (#499).
- **Restoring keeps a model's rules** also when none of the present diagrams stays: they go to a diagram the
  restore brings back. They were gone from the model.
- **An aggregate that leaves out some related elements says so** (#447): a
  relationship to a supertype reaches subtypes of which only some have the
  attribute added up, and the others were skipped without a word, so
  `sum([grape cost] of "blends")` gave a cuvée the cost of its vins clairs
  only. Validate (editor and API) now warns "4 of the 10 elements related by
  "blends" have no attribute "grape cost" (…)". Elements a `where` leaves out
  (`where type = "Vin clair"`, `where [grape cost] is set`) are left out on
  purpose and not reported. Values are calculated as before.
- **A rule whose own calculation fails says so** (#456): a division by zero, a
  square root of a negative or a text in a calculation made the comparison
  silently not hold, and with `not` in front it held. Validate (editor and API)
  now lists the rule as "could not be checked" for the element, with the
  calculation and why, and the rule does not hold under `not`, `none of` or
  `all of` either. The same goes for a calculated attribute without a value
  under `not`. A guard that decides the condition (`[ohmic power] > 0 and …`)
  leaves nothing to report.
- **Validate names mistakes that passed without a word:** a rule whose target
  is a relationship or no type at all (part of #400); an attribute of an
  unknown kind (#196; `text`, `bool` and `yesno` in a file are read as the kind
  they mean); an entered attribute that takes the place of one the supertype
  calculates (#255); and an element that stands for many through a quantity,
  added up once over another relationship (part of #316).
- **What is typed in an editor is not lost by closing it** (#492): Escape, the X and a click beside the element
  or relationship editor ask whether to apply, discard or keep editing when something was changed. Cancel
  still discards at once. Enter in the name field applies.
- **Sheets, balance spaces, lists and model rules ask too** (#535): Esc, the X or a click beside them threw away what
  was typed without a word, and unsaved rules went with the diagram. Each now asks whether to save, discard or keep
  editing, and Symlit's own question comes before a sheet, a balance space or a list in use is deleted, not the
  browser's. Sheets and balance spaces are edited in one and the same frame, where Save and Cancel stay in view.
- **Copies no longer land on each other** (#506, #516): each further paste goes one step beside the one before.
  A pattern, or an element of another diagram, placed by a click goes to the nearest free place beside the
  middle of the screen, and a pattern is brought into view. An element that *Update from pattern* adds does
  not cover one that is there.
- A **Stock's formula follows a renamed attribute** (#490), as other formulas do, and the note beside a blocked
  Apply names the attribute whose formula is wrong, and why.
- **Large backups can be restored** (#526): an import can have up to 100 MB instead of 10, and each project in it
  up to 12 MB. What is larger is refused with a message that names the limit, and **Back up all** warns when its
  file could not be imported. Large elements are written in several steps, which the embedded database needs.
- **Derived Formulas are calculated after an import** (#525): in a model without a Related Formula they kept the
  value the file held, or stayed empty, in the editor and in exports, while Validate calculated them.
- **More units are checked** (#458): T, Wb, H, C, S, eV, lm, lx and cd with their usual prefixes, and dpt. mT on
  an attribute in T, or eV on one in keV, passed without a word before. The unit picker offers them too.
- **mmHg, Torr, atm and inHg are pressures** (#595): they convert and are checked like kPa and bar, and the unit
  picker offers them. Before, a value in kPa went into an attribute in mmHg without a word.
- **A name that no element has is told** (#596): `sum([gives] of "does" where name = own [doing])` gives 0 when
  "Work and liesure" is misspelt in a Table, or after the element was renamed. Validate names the text, where it
  comes from, over a time span the first moment it holds, and the name that is probably meant.
- **A pattern always starts with the same option** (#424): without a choice, an
  alternative takes its first option, but the database returned the options in
  no fixed order, so now and then another one was taken. The first is now the
  one drawn furthest left (or topmost, where they stand below each other).
- **Formulas of a subtype read what it inherits** (#358): the type editor called
  them invalid and could not save the type, and Validate reported them on the
  metamodel, though the model calculated them correctly.
- **A text compared with a number by size is no longer silently "no"** (#468):
  with "infinity" in `[far limit]`, `if([far limit] > 100, …)` took its else
  value and a rule `not [far limit] > 100` held. Two values that `<` and `>`
  cannot put in order (a text and a number, a date and a number, two texts) now
  leave the formula empty and Validate says why, and a rule is listed as "could
  not be checked". `=` and `!=` and empty values work as before.
- **Every balance space keeps its label in sight** (#607): the label of a space around another covered the
  other's. Labels that would meet are stacked now, and a frame around another lies outside it.
- **Validate waits for the metamodel** (#438): pressed before it was loaded, it
  reported every element as having a missing type. When the metamodel cannot be
  loaded, it says that the model was not checked.
- **Sheets say why they are empty** (#341): a level whose relationship runs the
  other way or does not exist, and a column for an attribute nothing has.
- **Dates with a time of day are shown** (part of #420), in a date and time field,
  where the panel and the table showed an empty date.
- **Calculated values keep their digits** (#431): they were cut to six decimals,
  so that 0.0000005 became 0. Values under 0.1 now keep six significant digits.
- **Slow loops get their value** (#436): a loop whose gain is close to 1 (a
  recycle with a small purge, 0.5-1.9 %) needed thousands of rounds and was
  reported as not settling, leaving half its values empty. Repeating the loop
  now jumps ahead every three steadily shrinking rounds (Aitken's Δ²), so such
  a loop settles in a few rounds (the ammonia loop of modelling run 40 at
  1.5-0.8 % purge: all values, matching an independent calculation, 1 s
  instead of 2 min). A loop still closing in after 1,000 rounds is said to be
  still settling, with how much it changes per round, instead of being told
  to be broken; a loop taken for settled must also have nearly nothing left to change.
- **Identical relationships count each (#426):** two relationships with the
  same ends, name and values in one diagram (two checks that both read
  61 °C, two equal parts fitted in parallel) were counted once by every
  Related Formula, without a word. Each now counts. A linked copy in another
  diagram still counts once with its original, and so does the same
  relationship drawn anew in another diagram (from before linked copies).
- **Dates plus months or years (#403):** a formula that adds a value in
  months, years, weeks or hours to a date (`[works began] + [published
  duration]` with the duration in months) counts it as days, as before, but
  Validate now says so: "it adds a value in months to a date, which counts
  it as days: multiply by 30.4375 to convert". Adding something that is not a
  time at all (metres, euros) to a date is reported too.
- **Redefined attributes after an XMI import**: an element of a type that redefines an attribute (another
  formula, unit or kind than the type it specializes has) gets its own type's version. Before, it got the
  general one, and calculated other values.
- **What a model keeps through XMI** (#364): a value left empty stays empty instead of taking the type's start
  value. A reference names each element once, as Ecore requires; what that leaves out is counted at the top
  of the file. Ids with spaces work as references, and a day that EMF wrote as midnight is a day again.
- **Rules after an Ecore import** (#387): a rule imported from an Ecore
  file now names its type as a rule made in the metamodel does
  (`node:<type id>`). Before, a rule about a type whose name is its Ecore
  class name was given a bare id, matched no element and Validate said
  nothing: 9 of 14 rules of the airport model did nothing after a round trip.
  A rule about a type that is no class of the file is now named in the
  import's notes.
- **Update from pattern with different options** (#378): a diagram with
  inserts of one pattern made with different options now gets one review per
  insert. Before, each insert's own shared element made it show up again in
  the pass for every other configuration, compared with the wrong options:
  elements of other options were offered ticked as "New in the pattern"
  (216 wrong elements in an 18-storey tower). Reviewing one insert now
  reviews that insert only.
- Patterns: renaming a pattern in its settings shows the new name in the
  sidebar's pattern list at once; before, only after a reload.
- Canvas toolbar: **Align** is available only with two or more elements
  selected, as its label says; with one it did nothing.
- Formulas: `ifempty(x, default)` no longer falls back when `x` reads a
  related element's calculated value that cannot be calculated (an input
  left empty further up a chain). A running balance such as
  `ifempty(only([volume after] of incoming "followed by"), [start volume])`
  used to restart at the start volume after a gap, and every later step got
  a plausible but wrong value; now those steps stay empty and the element
  panel says which value further up is missing. No related element, or an
  entered input left empty, still gives the default. (#279)
- Related Formulas: a relationship from an element to itself (an organ's
  Sub and Super coupler on its own division, a step that repeats itself) was
  left out of every aggregate without a message. It now counts like any
  other; a formula that reads itself through it is reported as a loop. Two
  relationships with the same ends and name but different values of their
  own (octave shift -1 and +1) count as two, also in a `where`; the same
  relationship drawn in two diagrams still counts once. (#270)
- Units: `share(…)` gives a percentage, so a share attribute in % no longer
  gets a warning that it "gives a time (min)". The route's total is now
  checked like any sum: a limit `own [budget]` in hours against durations in
  minutes, or durations in different units along the route, are named in
  Validate and in the attribute editor. (#246)
- Element panel: a Derived Formula that reads a Related Formula, such as
  `if([capacity] > 0, round([load] / [capacity] * 100, 1), 0)` with
  `capacity` summed over "performed by", shows the value the table shows. It
  used to calculate the Related Formula without the element's relationships
  (0) and showed the else branch (0 %). A Related Formula that has no value
  yet now leaves such a formula not calculated rather than choosing a
  branch. (#247)
- Validate (also the API's) reports a model rule that reads an attribute no
  element of its type has, such as a misspelt `[reliabilty] < [threshold]`,
  with the closest name ("did you mean [reliability]?"). Such a rule never
  held, so a requirement it guards passed silently. What `where` and `has`
  read of related elements is looked for on every element and relationship
  of the model. (#215)
- Formulas: an `if()` whose condition compares a number attribute holding a
  text (such as "8 °C") is no longer decided as false, which took the else
  branch and calculated everything after it from the wrong value. It is now
  not calculated, and Validate names it among the values the text leaves
  empty. The same goes for `own [attribute]` and a `where` in a Related
  Formula. (#133)
- An empty value no longer reads as 0 when a rule compares by size: `<`, `>`,
  `<=` and `>=` do not hold for it. `any of "must meet" has [max power limit]
  < own [max power]` held for every requirement without a power limit and
  gave false errors. Use `is not set` to find empty values. (#188)
- Validate now reports a Related Formula aggregate that can only add up
  nothing because a name is misspelt: a relationship name that no
  relationship (and no metamodel relationship) has, such as
  `count(of "consist of")`, or an attribute that none of the related elements
  has, such as `sum([mas] of "consists of")`. Before, these gave 0 without a
  word. An element without the attribute still just does not take part as
  long as another related element has it. (#179)
- Same as has an effect in models: a rule for a type also looks at elements
  of a type that is Same as it (and `type = "…"` holds for them), as for a
  subtype. A rule made for a type a metamodel shows from another metamodel
  it builds on now looks at that type's elements (it matched none). (#68)
- A rule's issue names the related elements that made it hold, with the
  values it compared, and marks them: *Galileo matches this condition.
  Because of Full service (minimum usable satellites = 30, usable satellites
  of Galileo = 28).* (#176)
- Clearer refusals for formula forms that are not supported: two steps in
  one aggregate (`sum([x] of "made by" of "contains")`) no longer says
  "Mismatched parentheses", and a calculation in an `if` or `where` condition
  (`if(count(of …) > 0, …)`) or `own` on the left say what to write instead.
  (#183)
- The relationships CSV export has an `attributes` column with each
  relationship's attribute values as JSON (a share on `feeds`, a quantity on
  `consists of`), as the elements CSV has. (#169)
- Validate reports an icon an element or type cannot show, which it shows
  as the default box: a misspelt Lucide name (`Satelite`) or a custom symbol
  the project and its metamodels do not have. Each name once, with the
  elements that use it. (#57)
- Validate lists a rule that could not be checked once for all the elements
  it could not be checked for, naming the values it reads and why, instead
  of one line per element (one invalid formula gave 27 lines for one rule).
  Clicking the issue marks those elements and brings them into view. (#132)
- A rule is no longer reported as "could not be checked" when a side of an
  `and` is already false (or a side of an `or` already holds) without any
  missing value: `[spare price] is set and ...` for an element without a
  spare price. (#180)
- The XMI export keeps relationship attribute values: each relationship with
  values is written as an object of its link class (for example
  `CareStepFollowedByLink` with `share`), naming its source and target, and
  importing the XMI puts the values back on the relationship (#64).
- Validate reports a formula that can never give a value: text that does
  not parse, or a reference to an attribute the element does not have. It
  names the attribute, the elements it leaves empty and the reason, in the
  editor and in `POST /api/views/:id/validate`, for models and metamodels.
  Before, every value and rule built on it stayed empty without a word (#162).
- A rule that cannot be checked for an element, because a calculated value
  it reads cannot be calculated, is no longer skipped silently: Validate says
  the rule could not be checked for that element and names the value and
  why ("box length" of Orientkaj has no value yet) (#151).
- The editor's Validate no longer reports false multiplicity errors for
  relationships to elements that are not in the open diagram ("M3 has 0
  serves to Station" while 17 are drawn in the line's diagram). The project
  graph the editor reads dropped its elements' type ids, so they matched no
  type; it now agrees with `POST /api/views/:id/validate` (#61).
- A list value that is not one of its options, a multiselect option that
  does not exist and an impossible date (2030-13-45), as a project file can
  hold them, are no longer silent: Validate reports each one, and the
  elements table shows the stored value with a warning instead of the first
  option or an empty field. An empty list value shows as "–" (#150).
- A loop of formulas that an empty value keeps from being calculated (a
  dead-end station whose travel time has no segment to come from) is no
  longer silent: Validate reports the loop's values once, with the value the
  loop waits for. Before, the empty value hid the loop and every value round
  it stayed empty without a message (#63).
- Dates compare in rules and in a Related Formula's `where`: `[commissioned] >
  "2022-01-01"` was always false; two ISO dates now compare in time (#50).
- A loop of Related Formulas no longer empties values silently: Validate
  reports every attribute in the loop and every one that depends on it, with
  the loop's path, which the attribute's editor shows too (#63).
- A rule `for` a type also looks at elements of the types that specialize it
  (Generalization), and `type = "…"` naming a type matches them too: a rule for
  Offshore platform no longer misses an Offshore substation (#53).
- `POST /api/views/:id/validate` reports what the editor's Validate does: the
  metamodels' and the model's own rules (they were skipped), loops of
  formulas, and a metamodel's rules for its own diagrams. `GET
  /api/projects/:id/graph` returns a model's calculated values (#51).
- Validate, in the editor and the API, reports an element that lacks an
  attribute of its type which a Related Formula or a rule reads, and which
  they silently left out (#52). One that nothing reads is not reported, so a
  type can gain an attribute that older elements do without.
- Validate reports a loop of formulas once, naming the values in it, and one
  line for the values that depend on it, instead of one line per value each
  repeating the loop (32 lines for one rework loop) (#132).
- A loop of Related Formulas weighted below 1 (a 5 % rework path back) now has
  its value: the loop is repeated until it settles. Only a loop that never
  settles is reported and stays empty (#63).
- Date arithmetic: a date attribute counts in days in a formula or a rule, so
  `[end] - [start]` is a duration in days; it was "not numeric" (#50).
- Multiplicities are counted over all of a model's diagrams, as formulas and
  rules count relationships: an element shown in a second diagram no longer
  gets "needs at least 1" there, and a relationship drawn in two diagrams
  counts once (#61).
- A rule whose target names its type by name (as project files often do), and
  `type = "<name>"` in a condition, also take in the types that specialize it,
  as a target stored by id does since #53 (#131).
- Importing a project file fills an element that lacks attributes of its type
  (or of a type its type specializes) with copies of them, as the editor does
  for a new element, so formulas and rules no longer leave it out (#52).
- A text in a number attribute (`capacity = "78 Ah"`, from an import) no
  longer empties formulas silently: Validate names it and every value it
  leaves empty, and the element's panel says what the field holds. Rules no
  longer read a value that cannot be calculated as 0: only "is not set" holds
  for it, as when it is compared with a calculation (#133).

## v0.1.0 – first local edition

Symlit runs entirely on your machine: one Node.js process serves the app and
API, with an embedded PostgreSQL (PGlite) by default or your own PostgreSQL via
DATABASE_URL. No account, no external requests.

### What's in it
- Metamodels and instance models: define element and relationship types, then
  model systems typed by them; diagrams, patterns, model rules and validation.
- Diagram editor: one bidirectional handle per element side, Auto Layout,
  table view, undo/redo, screenshots, AI metamodel assistant (optional,
  Gemini key).
- Clearer editor: one vocabulary (element, type, relationship, diagram),
  a labelled canvas toolbar, a searchable palette of all types, element
  styling (icon, colour, shape, border), attributes with a unit catalog,
  and a Save button with its state beside it (Ctrl+S saves).
- Patterns: reusable snippets of model elements; metamodels can ship
  pattern libraries for the models that use them.
- Project templates: start from an example; a template can bring its
  metamodel along. Templates use the JSON export format.
- Six guided tutorials whose steps check the result in the model, each with
  its own example: Symlit basics, Production with PPR, Calculate with
  attributes, Classify and review, Structure and views, Reuse and variants.
  Export (JSON/CSV).
- Attributes: calculated values follow their inputs everywhere (editor,
  table, new elements); an input without a value means "not calculated yet"
  instead of blocking the editor; elements inherit the attributes of the
  types their type specializes. Formulas have functions: min, max, sum, avg,
  round (to decimals), floor, ceil, abs, sqrt. The help lists how formulas
  work.
- Related Formulas: attributes calculated over the elements an element is
  related to, in all diagrams of the project, for example
  sum([mass] of "consists of" where [status] = "released"). Roll-ups over
  several levels come from formulas that read the related elements' own.
  The editor shows what was counted and calculates live; exports carry the
  calculated values. References are stored by id, as in a Derived Formula,
  so renamed attributes and relationships keep working. A model's
  relationships record which metamodel relationship they were made from,
  and validation accepts them by it. Renaming a metamodel relationship
  renames the models' relationships made from it.
- Attributes on relationships: a metamodel relationship defines attributes
  (a cost, a distance, a fulfilment degree), the relationships drawn from it
  in a model get them and take values, and older ones are offered the
  missing ones. Related Formulas and rules read them through the
  relationship that reaches a related element:
  sum([quantity] * [mass] of "consists of"),
  any of "is provided by" where [fulfilment degree] >= 0.8. A relationship
  can have Derived Formulas over its own attributes. The attribute editor is
  the same as for elements.
- Multiselect attributes: any number of choices from a type's options, picked
  in the editor or in the table; the table filter finds them, and a rule's
  condition looks at each chosen option.
- Rules that tag: tags have a column in the table, and the table filter
  finds them.
- Rules as text: a rule reads for Drone where [range] < 15, and the rules
  panel's lists edit the same line. Conditions can compare two values or
  calculations ([price] < [total cost], count(of "consists of") < 2) and
  check related elements (none of incoming "executes"). The lists offer
  relationships by name, an "exists" for related elements, comparisons that
  fit the attribute and a list's options. Rules look at the relationships of
  all diagrams and follow renamed attributes, relationships and types.
- Copies of projects (duplicate, import) keep naming the same relationships:
  formulas, rules and recorded metamodel relationships follow the new ids.
- Versioned database migrations applied on start; strict server-side
  validation of elements and relationships.
- Projects: the list shows when a project was last edited and can be sorted;
  start a model from a metamodel, duplicate a project, or import a JSON
  export as a new project (project list → Import). Deleting a metamodel
  warns about the projects that use it.
- Saving: optional auto-save; a diagram changed in another tab or through
  another diagram is never overwritten unnoticed, you choose which version
  to keep. The element and relationship panels say "Apply" (they change the
  diagram; Save in the header writes it).
- Editing: F2 renames the selected element right on its card; validation
  results stay open in a panel beside the canvas.
- An element added from the palette right after opening a model, before the
  diagram has loaded its metamodel, gets its type's style and attributes as
  soon as the type is known (it used to stay without them).
- Reduced motion: when the system asks for less motion, panels, dialogs and
  menus open without slide and fade animations.
- Validation checks multiplicities: an element with too few or too many
  relationships of a metamodel relationship is reported ("rotating has 1
  PP' relation from Product, needs at least 2"). A multiplicity is one UML
  range for the target end (`1..*`) or one per end, `source : target`
  (`2..* : 1..2`). Relationships defined on a supertype count for the
  elements of its subtypes.
- Safety: other websites cannot create, change or read projects in a running
  Symlit. If you open Symlit under a host name other than `localhost` or an
  IP address, add it to `SYMLIT_ALLOWED_HOSTS`.
- Tests: unit, API (PGlite and PostgreSQL 16) and browser (Playwright) in CI.

### Fixed
- Saving a diagram with an element created since it was opened reset the
  undo history.
- Saving a diagram after showing an existing element in it was refused as if
  the diagram had been changed somewhere else.
- In a formula, a minus sign after * or / was applied wrongly (2 * -3 gave -3).
- A relationship let go on a card, not on one of its handles, created
  nothing; it now connects to the card's nearest handle.
- Opening another diagram of a project kept the table the last one was left
  in.
- An imported project could not be told apart from the one of the same name
  it came from; it is now marked "(imported)".
- Removing a tutorial removed the copies made of its model without asking;
  it now names every project that goes and asks first, and only the Reuse
  tutorial, which asks for copies, removes them.

Docs: README.md, docs/ARCHITECTURE.md, docs/BACKLOG.md.

# Metamodels

A metamodel defines the types and relationships that models can be built from.

## Types

On the **Add elements** tab, click a kind to place a new type in a free spot, or drag it to
where you want it. The kinds are:

Object · Behavior · Concern · Performer · Need · Event · Capability · Measure · Interface

A **Measure** is a quantity in its own right, such as a cost, a performance parameter or a key
performance indicator, rather than an attribute of something else. Give it a Number attribute with
a unit for its value; formulas and rules use it like any other type's attributes, and a Related
Formula on, say, a Process can sum the measures linked to it.

A new metamodel offers every kind of type and of relationship in the palette. To offer fewer,
open *Kinds of types and relationships it offers* when you create it, or use **Edit** on the
metamodel's card in the project list later; a preset ticks a typical choice (a system context, a
requirements language, and so on). Nothing already drawn is removed, only what the palette offers
changes.

A metamodel can **build on other metamodels**: choose them with *Build on metamodels* in the
editor header. Their types then appear in the palette, to use and to specialize. A metamodel
cannot build on one that already builds on it.

Double-click a type to edit it:

- **Attribute metadata:** the tag button beside an attribute records where its value comes from
  and who entered it (Source, Author, Domain, or fields of your own). It is kept with the attribute.
- **Numbers:** a number field takes `3.2` and `3,2`, `1.200,50` and `1 200`, and keeps it with a point. A
  text that can mean two numbers (`1,200`) is not guessed: the field asks for one of them. In formulas and
  rules, write a point.
- **Range:** the arrows button beside a Number or calculated attribute records the lowest and highest
  value it may take (a battery of 400 to 750 Wh, a tolerance, a design limit on a result), on a type,
  an element or a relationship. A range changed on a type reaches its elements that still have the
  type's previous one; an element with another range keeps it, and its panel offers **Use the type's**. Either bound may stay empty. Formulas and rules keep calculating with the value itself;
  the range is shown under it and in the table, and Validate says when the value lies outside it.
  A range keeps the unit it was given in: when one element's unit becomes kPa, its type's limit of
  125 mmHg stays 125 mmHg, and the value is converted to compare it. The range's window can turn the
  bounds into the new unit.
  Tick **above** or **below** beside a bound that is not allowed itself: "below 12 g/L" and "12 to 17 g/L" are then
  two bands that do not both take 12.
  `lowest([x])` and `highest([x])` read the bounds in a formula or rule (see below).
- **Attributes:** named values of eleven kinds: Text, Number (with a unit from the unit catalog),
  Yes/No, Date, Choice (one choice from options), Multiselect (any number of choices from options),
  Lookup table (rows of values for a formula to look up, see below), Derived Formula, Related Formula and Stock
  (all calculated, see below), and Check (what a requirement demands, see below). The value given on a type is the default each new
  element starts with; a Multiselect starts with nothing chosen unless the type ticks some.
- **Style:** icon, colour, shape and border. The icon is any [Lucide](https://lucide.dev/icons) icon (search by
  name) or a symbol of your own: upload an SVG or PNG in the icon picker. A symbol belongs to the metamodel, and
  models that use the metamodel show it. SVGs up to 20 kB are kept as drawings; other images are scaled to 64 px.
  For the notation of a method, the shape **Symbol** draws the elements as their icon, large and without a card, with
  the name under it; **Name over symbol** puts the name in a box above it, as in a fault tree.
- **Abstract:** models use the types that specialize this type, never the type itself. The palette
  lists it but does not place it, and Validate reports an element that has it as its type.

A new element of the type gets copies of its attributes and follows its style. Later changes to
the type's attributes partly reach existing elements. An attribute the type gained does not by itself: their editor offers to add
it, to one element or to all in the diagram that lack it, and so does the table. A changed **value**, **unit**, **range**, **options** or **description**, or the
**formula** of a calculated attribute, does reach them: saving the
type gives every element whose value (or formula, …) is still the type's previous one the new one, and
recalculates its values, in every model. An element whose value or formula differs was changed on purpose
and keeps it; its editor shows what the type gives and offers **Use the type's**. So a type can be a catalogue part: a
number corrected from the datasheet reaches every part that still has the old one. A value and its
unit go together, and a value removed from the type stays on its elements. An element that lacks an attribute
the new formula reads keeps its formula too, until that attribute is added. Later changes to the
style reach every element that still matches its type.

In a model, an attribute that comes from the type is the metamodel's: its name, kind, description and options are the
same on every element, so that rules, sums and sheets can rely on them, and it cannot be deleted on one element. The
element gives its value, unit, range, metadata and, where it needs to, a formula of its own. It can also enter a number that the
type calculates, or calculate one that the type leaves to be entered; its editor then says so and offers **Use the
type's**. The same goes for an attribute that has another name, kind or options than its type's, for example because the type was changed
since; until then it can be edited and deleted freely. An element that has chosen an option the type took away keeps
its options and its choice. **Add attribute** gives an element attributes of its own, which it can change as it likes.

## Calculated attributes

An attribute of the kind **Derived Formula** is calculated from other attributes of the same
element:

- numbers (written with a point, `0.5`), `+ - * /`, `^` for a power (`[MCU] ^ 0.6859`, read
  from the right, and before a minus sign: `-2 ^ 2` is -4), parentheses and minus signs (`2 * -3`);
- functions, their values separated by commas: `min`, `max`, `sum`, `avg` (or `average`) over
  any number of values, `round(x)` or `round(x, decimals)` (halves away from zero), `floor`,
  `ceil`, `abs`, `sqrt`, `pow(x, y)` (the same as `x ^ y`), `exp(x)` (e to the power of x),
  `ln(x)` (natural logarithm) and `log(x)` (base 10) or `log(x, base)`, `sin`, `cos`, `tan`
  and `asin`, `acos`, `atan(x)` or `atan(y, x)` with angles in radians, `rad(degrees)` and
  `deg(radians)` to convert, `factorial(n)` and `comb(n, k)` (in how many ways k of n can be
  chosen), and `pi`. For example `max([price], 10)`, `round([mass] / 7, 1)`,
  `1 - exp(-0.04 * [boil time])` or `[radius] * sin(rad([elevation]))`;
- other attributes in square brackets, by name: `[print time] * [machine rate]`. Typing `[`
  offers them. A formula can use another calculated attribute, but not itself.
- `if(condition, a, b)`: `a` when the element meets the condition, else `b`. The condition is
  written as after `where` and as in a model rule, and is about the element itself:
  `if([shape] = "ring", 1, 2)`, `if([electrified] is true and [length] > 10, 1.2, 1)`,
  `if([measured] >= [target] * 0.9, 1, 0)`, `if(not [refrigerated], 20, 4)`. A Yes/No attribute alone
  is a condition. A Choice, Yes/No or Multiselect value is
  tested this way (`[zones] = "1"` holds when zone 1 is chosen). Only the value taken is
  calculated. The condition compares as `where` does: an empty number compared by size (`<`, `>`)
  makes the result *not calculated yet*.
- `count([zones])`: how many options of a Multiselect attribute are chosen (0 when none).
- `lowest([consumption])` and `highest([consumption])`: the lowest and highest value of the
  **range** of a number, entered or calculated, for a best or worst case: `round([capacity] * 0.9 / highest([consumption]))`. In an
  aggregate they read the related element's range: `sum(highest([mass]) of "consists of")`. Where a
  bound is not set, the value itself counts: a value without a range is its own lowest and highest.
  They give the number of a bound also where the bound itself is not allowed: compare with `>=` there.
  On an attribute of another kind they are a mistake.
- a Date attribute counts in days, so the difference of two dates is a duration in days:
  `[end] - [start]`, in weeks `([end] - [start]) / 7`. A time of day counts as part of a day.
  A date plus or minus days is a date: `[brew date] + [lead time] / 24` gives `2027-01-03T12:00`,
  shown and stored as a date, and a rule `[ready date] < "2027-03-01"` compares it as one.
  `min`, `max` and `avg` of dates are a date, and `floor`, `ceil` and `round` of a date give a
  whole day. `today()` is today's date, and a date in quotes counts as a date too: an age in
  years is `(today() - [launch date]) / 365.25`, days left `"2027-03-01" - [ready date]`. A value
  that uses `today()` changes from day to day. Anything else with a date (two dates added, a
  date times two) is a mistake.
- `year(date)`, `month(date)` and `day(date)` take a date apart, and `date(year, month, day)`
  puts one together: `month([date]) >= 11 or month([date]) = 1` is November to January of any
  year, `date(year([harvest]) + 1, 1, 1)` the first of January after the harvest.
- `months(from, to)` counts the whole calendar months between two dates (12 from 2026-05-12 to
  2027-05-12, 11 a day earlier), and `addmonths(date, n)` gives the date n months later, on the
  month's last day when it is shorter (31 January and one month is 28 February).
- a formula can give a text: `if([hardness] < 8.4, "soft", if([hardness] <= 14, "medium",
  "hard"))`. A text in quotes can only be the result (a value of `if` or `ifempty`, or the whole
  formula), not be calculated with. Rules and `where` compare it like any text: it can equal a value, but
  `<` and `>` between a text and a number have no answer, so the formula stays empty and says so.
- `ifempty(x, default)`: `x`, or `default` when there is no `x` to take (an input without a
  value, a division by zero, `max` over no related elements). A mistake in `x` still shows, and
  so does a gap: when there are related elements and one of them has no value to take, or a
  `where` cannot be decided for it, `x` stays empty and names the element and the attribute. A
  running balance does not silently restart at the default, nor a total show 0. For a default per
  related element, write it on its value: `sum(ifempty([mass], 0) of "consists of")`.
- `[x] is set` (in `if` and `where`) asks the same: no when there is no value to take, while a gap
  further up a chain is still said. `max([step] of "has" where [step] is set)` leaves out the last
  of a chain, whose step to the next cannot be calculated.
- `lookup([table], a, b, …)`, `step([table], x)` and `interpolate([table], x)` read an attribute of the
  kind **Lookup table**, see *Lookup tables* below.
- When an attribute it uses has no value yet, or it would divide by zero, the result is *not
  calculated yet*: it stays empty and nothing is blocked.
- Results follow their inputs wherever those are edited: in the editor, in the table, and for a
  new element of a type.
- Units are not converted for you: grams to kilograms is `/ 1000` in the formula. But a formula
  works out the unit of its result from the units of what it reads (`[power] * [hours]` in kW
  and h gives kW·h), and the editor shows it when the attribute has no unit of its own. Validate
  warns ("Units: … may be off", also for the comparisons of a rule) where units do not fit: adding or comparing values of different
  quantities (kg + m) or of one quantity in different units (MWh + kWh), or a result in another
  unit than the attribute's with no conversion in the formula (MWh on an attribute in GWh). A
  number in the formula counts as a conversion or a factor with a unit of its own (`* 24`,
  `* 8760`), so only a factor turned round (`* 1000` where `/ 1000` converts) is reported then.
  Temperatures in K, °C and °F are not mixed without their zero point: °F on an attribute in °C
  says to subtract 32, then multiply by 5/9. A difference of two temperatures fits K as well as °C,
  and a value in K added to or taken from one in °C counts as a difference. Money converts between
  €, k€, M€ and bn€ (also "Mio. €", "Mrd. €"), not between currencies. Units can be written as standards
  write them (`W/m²K`, `kWh/m²a`, `kKh/a`), powers also as `m3` or `m^3`; a number can be typed with its unit
  (`1000 kg`), and one in another unit than the attribute's is asked about. `mK` on its own is a millikelvin, within a unit metre kelvin.
  Pressures can also be in mmHg, Torr, atm and inHg.
  `T` is the tesla (a tonne is `t`), `C` the coulomb, `S` the siemens and `H` the henry.
  A unit word Symlit does not know ("doses", "vials") counts as a quantity of its own. Warnings
  only: values are calculated as before.
- A formula sees only its own element. `sum` adds up values of that element; there is no sum
  over other elements.

Model rules can test a calculated value like any other. The editor's **Help** lists the same.

## Interfaces

An **Interface** is where a part is connected to others: a port, a plug, a flange. It is an element of its own, and
needs nothing but types and relationships:

- Draw a type of the kind Interface, such as *Charging cable*, and a **Composition** from the part's type to it
  (*Charger* has *Charging cable*). The multiplicity says how many a part has; a new Charger gets at least that many
  straight away.
- Draw the relationship between the two interface types that fit each other: *Charging cable* charges *Charging
  socket*. Its multiplicity says how many connections each one must and can have: `controls` from *LAN switch* to *Network
  port* with `1 : 0..24` means that every port needs one switch, and a switch takes up to 24 ports.
- A relationship straight between two parts, such as *feeds*, stays possible where the interfaces do not matter.

Formulas, rules, checks and sheets of the part read through to what its interfaces are connected to. On *Charger*,
`sum([battery] of "charges")` adds up the buses, though *charges* runs from cable to socket, and `[current] of
"charges"` reads the relationship's own values. Each bus counts once, also when two cables lead to it. On the cable, the
same formula reaches the socket: put a formula there when it is about the socket's values. A
[balance space](Models#balance-spaces) with the charger inside counts what flows through its interfaces.

In a model, interfaces are [folded into their part](Models#interfaces) until they are needed.

## Lookup tables

An attribute of the kind **Lookup table** holds rows of values that formulas look up: a priority over
ranges of ratings (an FMEA's action priority over severity, occurrence and detection), a tariff
by band, a heating curve given as points, a heat pump's COP over two temperatures. Its value is
written as text, one row per line, the first line naming the columns; the cells are separated by
`;` or `|`, or by tabs, so rows copied from a spreadsheet can be pasted. The editor shows the
table as it is read. Like every attribute, the type's table is the default each new element
starts with, and an element can change its own copy (one heating curve per network).

- `lookup([table], a, b, …)` gives, from the **first** row whose first cells match `a`, `b`, …,
  the cell of the next column, as a number when it is one and otherwise as a text. A cell
  matches a number equal to it, a number in a range (`9..10`, `7-8`, `-30..-10`), a comparison
  (`>= 7`, `< 3`), a text equal to it (case aside), and `*` or an empty cell matches anything.
  A Text or Choice is looked up as it is entered, so a risk table can have rows like `S3 ; E4 ; C3 ; D`.
  A last row of `*` catches every case the rows above leave out; without one, a value no row
  matches is reported as a mistake that names the values. A calculated value counts as it is
  shown, so 0.7 + 0.1 is in a row for `>= 0.8`. For example
  `lookup([AP table], [severity], [occurrence], [detection])` gives `H`, `M` or `L`, and a rule
  can test `[action priority] = "H"`.
- `interpolate([table], x)` reads the first column as points and the second as their values,
  and gives the value at `x` on the straight lines between the points; beyond the first and
  last point the value stays as it is there. `interpolate([heating curve], [outdoor
  temperature])` with the rows `-12 ; 125`, `0 ; 100` and `15 ; 80` gives 112.5 at -6 °C.
- `interpolate([table], x, y)` reads three columns, a grid over `x` and `y` with the values in
  the third, and interpolates in both: `interpolate([COP map], [source temperature], [sink
  temperature])`.
- `step([table], x)` keeps each row's value until the next row starts: it gives the second column
  of the last row whose first cell is not above `x`. That is how a schedule, a tariff by time of
  day or a version valid from a date on is written. Before the first row it is a mistake.
- A table can hold several values per row. A column's name in quotes at the end picks one:
  `step([day], [hour], "price")`, `lookup([sizes], [diameter], "wall")`,
  `interpolate([curve], [flow], "efficiency")`. Without a name it is the next column.
- In a balance space with a time span the value looked up can be the time:
  `step([day], time in h, "price")`. The value changes exactly where the table does, also between
  two steps of the span.
- The first value of all three is a Lookup table attribute of the same element, or the table a related
  element holds, read with `only`: `interpolate(only([fuel index table] of "is of type"), [fuel])`
  in a Related Formula, so a table kept once on an aircraft type serves every aircraft of it. For
  a table two steps away, the element in between passes it on with a Related Formula
  `only([fuel index table] of "is of type")`. The other values are calculated like any value.
  They work in a Derived and in a Related Formula, so the keys can come from
  related elements: `lookup([AP table], max([severity] of "causes"), [occurrence], [detection])`.

## Calculated over related elements

An attribute of the kind **Related Formula** is calculated over the elements this one is related
to. It reads as it means:

```
count(of "consists of")
sum([mass] of "consists of")
sum([mass] of "consists of" where [status] = "released")
max([lead time] of incoming "supplies" where [critical] = yes and [lead time] > 30)
[mass] + sum([total mass] of "consists of")
```

- `count`, `sum`, `avg` (or `average`), `min`, `max`, `list` and `only`, then `of` and which related elements:
  `of "name"` follows relationships of that name to the elements they lead to, `of incoming
  "name"` to the elements they come from, `of all` takes every related element (`of all
  outgoing`, `of all incoming`). Names are matched in any case.
- Inside the parentheses, attributes are those of the related element; outside, those of this
  one. What is added up can be calculated: `sum([mass] * [quantity] of "consists of")`.
- `where` keeps some related elements. Its condition is written as in a model rule: an attribute,
  `type`, `name` or a calculation compared with another value, a number, a text in quotes or yes/no,
  with `=`, `!=`, `<`, `>`, `<=`, `>=`, `contains`, `is set` and `is not set`, combined with `and`,
  `or`, `not` and parentheses.
- `own [attribute]` is this element's value, not the related element's, on either side of a
  comparison and in what is added up:
  `count(of "includes" where [voltage rating] < own [max voltage])`,
  `sum(if([level] < own [top level], 1, 0) of "stops at")`. `own name` is this element's name.
- One relationship per aggregate. For a second step, write one aggregate inside the other; the inner
  one is taken on each related element: `sum(count(of "contains") of "consists of")`. For a total
  over several levels, the related elements read their own Related Formula, as in the last example.
- `along` instead of `of` goes on from element to element, over any number of steps, and takes every
  element it reaches **once**, also when several ways lead to it:
  `count(along "feeds" where [nitrate] > 50)`, `max([nitrate] along incoming "feeds")`,
  `list(name along "depends on")`. In a model, an element's panel shows this without a formula, under **Everything
  behind it**: the elements it leads to and those that lead to it; **Add as attribute** keeps the number.
  - It ends on a ring by itself. An element on the ring is then reached too, coming round, so it counts
    itself; `where name != own name` leaves it out.
  - It goes one way: with the relationship, against it (`along incoming "feeds"`), or over every
    relationship (`along all outgoing`, `along all incoming`).
  - It adds up elements, not quantities on the way: for the mass of 4 wheels, let each level add up the
    one below, as in the last example. Validate points it out. For the same reason it cannot read a
    relationship's attributes (`link [x]`).
  - Names after `along` stay names, since they stand for elements and relationships of several types: a
    rename is not followed.
- A loop (a rework path back to an earlier step, a recycle in a process) has a value when less comes
  back each round than went in, for example `[time] + sum([share] * [total] of "next")` with a 5 % share
  back. Symlit solves the loop's values together, as equations, so a recycle with a small purge or a
  loop whose values depend on each other (a conversion that depends on what goes round) gets its exact
  value in a few steps. A loop that grows for ever is reported with the reason (everything that goes
  round comes back, each round adds something and nothing takes it out, values only pass each other
  on) and stays empty; the reason is the same on every value of the loop.
- The relationships of **all diagrams** of the project count, each once, with the open diagram as
  it is now (unsaved changes included). That is unlike model rules' conditions on connected
  elements, which look at the open diagram.
- `share` keeps routes apart: it follows a relationship from this element to where it ends, route by
  route, and gives the percentage of routes whose total
  meets a comparison:
  `share(sum([duration]) <= 240 along "followed by" by [share])` is the share of patients who are
  through within 240 minutes. A mean cannot say that: where routes come together in one element, one
  value per element holds their average, not how many are over the limit.
  - A route's total adds up the value over its elements, this one included. An element without the
    attribute adds nothing; one whose value is still empty makes the result not calculated yet.
  - `by [share]` weights each branch: the attribute of the relationship, or else of the element it leads
    to. Shares count relative to the other branches of the same element, so 85 and 15 mean the same as
    0.85 and 0.15. Validate names an element whose branches add up to neither 100 nor 1, since the
    result alone does not show that some share is missing or counted twice. Without `by`, every route counts the same (`share(sum([lead time]) > 30 along
    "supplied by")` is the share of supply routes longer than 30 days).
  - Compare with `<`, `<=`, `>`, `>=`, `=` or `!=`, with a number or `own [limit]`. `along incoming
    "followed by"` follows the relationship backwards.
  - The editor lists the routes with their share and total and marks those that fail, so it shows which
    steps to look at.
  - A loop (5 % come back) is followed round until a route counts for less than a ten-millionth; with
    `by` that settles. Without `by`, or when nothing leaves the loop, the formula says so and has no
    value. Routes are followed one by one, up to 200,000 steps in all.
- `divisor` finds the number to divide the related elements' values by so that their rounded quotients
  add up to a total, as seats are allocated to parties or a budget to projects in whole units:
  `divisor([votes] of "contests" where [qualifies] = 1, 630, "sainte-lague")` on the election, and
  `round([votes] / [divisor])` on each party.
  - `"sainte-lague"` goes with `round`, `"dhondt"` with `floor`. The total is a number, an attribute of
    this element (`[seats]`) or a calculation, and must be a whole number.
  - Any number within a small range is a divisor; the value is a short one near its middle, so a
    published divisor may differ from it and still give the same seats.
  - When two elements tie for the last one, no divisor gives the total: the attribute stays empty and
    Validate names them.
- `list` and `only` take any value, also a text: `list([country] of "made by")` gives the
  different values in alphabetical order, comma-separated (`China, Taiwan`);
  `only([country] of "made by")` gives the value when all related elements have the same one,
  and stays empty when they differ (Validate names the values). Both leave out related elements
  without a value.
- `list` and `only` also read the related elements' own **name**, **type** and **description**:
  `only([name] of "at berth")` shows a call's berth, `list([name] of "crewed by")` its crew. It
  follows a rename. An attribute called `name` on the related element comes first.
- Over no related elements, `count` and `sum` give 0 and `avg`, `min` and `max` are *not
  calculated yet*. Related elements without the attribute do not take part, and Validate says
  so when only some lack it (`4 of the 10 elements related by "blends" have no attribute "grape
  cost"`): leave them out on purpose with `where type = "Vin clair"` or `where [grape cost] is set`
  and the warning goes. One whose value is
  still empty makes the result not calculated yet. `ifempty(x, default)` gives a default instead:
  the first step of a chain starts at 0 with
  `ifempty(max([end] of incoming "followed by"), 0)`. When a step before it cannot be
  calculated, the chain stays empty from there instead of starting again at 0. Around `sum` or
  `count` a default is never used, because over nothing they are 0; the editor and Validate say so
  (unless the default is 0). Ask for the count: `if(count(of incoming "followed by") = 0, [start], …)`.
- References are linked, as in a Derived Formula: a renamed attribute or relationship keeps working and
  shows by its new name. This element's own attributes are always linked. Inside an aggregate, a
  reference is linked when the related elements share the attribute, because they got it from one type
  (or from a type it specializes). A relationship's name is linked when it stands for one relationship
  of the metamodel: a model's relationship records which metamodel relationship it was made from when
  Symlit's suggestion is used, and older ones are linked once when Symlit starts. Anything else is
  matched by name; the editor says so. On a type, the metamodel's relationships tell which types an
  aggregate reaches, including a type related to itself ("Part consists of Part").
- The editor shows which related elements it used and how many a `where` left out, and offers this
  element's relationships to insert. A Derived Formula can use a Related Formula of its element.
- A relationship from an element to itself counts like any other (a coupler from a division to itself).
  A related element counts once, but each relationship to it with values of its own counts on its own:
  two couplers from I Choir to itself, octave shift -1 and +1, are two.
- A loop (a rework path that leads back, so that a total reads itself) has no value: the attribute stays
  empty, and its editor and Validate name the loop.

### A value for each entry of a list

A stream carries several gases, a plant costs something every month. Instead of an attribute for each
(`flow H2`, `flow N2`, `flow NH3`, …), one attribute can hold a value for each entry of a list.

1. In the attribute's editor, choose **Holds: One for each of several** and say what they are (Gases) and which
   (H2, N2, NH3). This makes the list, in a model as in a metamodel. **Lists** in a metamodel's sidebar makes one too.
2. The next attribute offers the list: **Holds: A value for each of Gases**. Number, Derived Formula,
   Related Formula and Stock can; the unit and the range are the same for every entry.
3. **Add another** beside the values adds an entry to a list of the open project, for everything that has a value for
   each. **Lists** in the sidebar renames, sorts and takes out; a model shows it once it has a list of its own.

Models based on the metamodel follow it: their elements have a field, or a result, for each gas. A gas
added to the list is there everywhere, and a formula is written once:

- `[flow] * [molar mass]`: read by an attribute with a value for each gas, another such attribute gives the
  value of the **same** gas. One with a single value (a temperature) gives that.
- `[flow] for "NH3"`: one gas's value, anywhere. It follows a rename.
- `sum([flow])`, also `min`, `max` and `avg`: over all entries. `[flow] / sum([flow])` is each gas's share.
- `sum([flow] of incoming "feeds")` adds up over the related elements, gas by gas. In an attribute with one
  value, `sum(sum([flow]) of incoming "feeds")` adds up over the gases too.

An attribute with one value cannot read `[flow]` alone: the editor and Validate say so and what to write
instead. A rule that reads one is checked for each entry, and its message names those it does not hold
for; Validate checks ranges for each entry too.

Taking an entry out of a list asks first, because what models hold for it is then no longer shown or
calculated with. Two lists at once (a flow for each gas *and* month) are not possible, nor is reading the
entry before or after.

Wherever values are listed, there is one for each entry, named `flow for H2`: the table has a column for
each, a sheet's column `[flow]` becomes one for each (`Flow (H2)`), a [balance space](Models) balances
`flow` gas by gas and draws a curve for each, and CSV, Ecore and XMI exports, which know no lists, write
an attribute for each. A project file (JSON) keeps the list.

### Stocks: amounts that change

An attribute of the kind **Stock** is an amount that is held and changes: the water in a reservoir, the
gas in a loop, the parts in a store. Its formula says where it starts and how fast it changes:

- `starts at 5000000 changes by [net flow] per s`
- `starts at 0 changes by sum([flow] of incoming "feeds") - 0.5 * [water] per h`
- `starts at steady changes by [in] - [out] per h`: from the amount at which nothing changes

The rate can read anything a Related Formula can, the Stock itself included. `per` takes s, min, h, d,
wk or a, and says what time the rate is meant in: 3 m³/h is `3 per h`. Time passes where a model puts the
element in a [balance space](Models#over-time) with a time span; in a space without one the Stock is at
rest, and in no space at all it has no value and Validate says so.

A Stock can also be something that is **on or off** and stays so until told otherwise: a pump that
starts when the tank is nearly empty and stops when it is nearly full.

- `starts off turns on when [level] < 20 turns off when [level] > 80`

It is 1 while on and 0 while off, so a flow is `30 * [pump]`. It turns at exactly the moment its
condition begins to hold, and at once when that is so at the start. Leave a distance between the two
levels: with none, it would turn on and off without end, and the space says so. It needs a time span.

Any formula and rule of such a model can read the time:

- `time in h`, as in `if(time in h >= 2 and time in h < 14, 0.004, 0.019)`;
- `max([level] over time)`, also `min` and `avg`, and `total([power] over time in h)`, which adds up MW
  to MWh;
- `[level] at 6 h`, `[level] at start`, `[level] at end`;
- `time when [level] > 3`: the first moment at which it holds.

### Checks: what a requirement demands

An attribute of the kind **Check** holds what the elements that satisfy a requirement must keep, as a
condition: `[spacing] <= 500`. It is read on **each** element the requirement is "satisfied by", and its value
is `passed`, `failed` or `undecided`. Give the requirement's type the attribute and leave it empty; each
requirement then gets its own. A check written on the type is what its requirements start with.

- `[mass] <= own [limit]`: `own` reads the requirement, so its limit can be an attribute;
- `[spacing] <= 500 m`: a number can have a unit, which must be that of the attribute;
- `[length] <= link [limit]`: `link` reads the relationship between the two;
- `[runtime] >= 6 and [weight] <= 120`: each part concerns the elements that have the attribute;
- `sum([mass] of "satisfied by") <= 120`: all of them **together**. `[mass] <= 120` lets every one weigh 120;
- `any of "satisfied by" has [deceleration] >= 5`: one is enough; `count(of "satisfied by") >= 2`: there are two.

What is not known is neither kept nor broken:

- An element without the attribute is left out, and the editor lists it. When no element has it, the check is a
  mistake, and Validate offers the name that was probably meant.
- While a value is empty or cannot be calculated, the check is undecided. One element that breaks it is enough
  for failed all the same.
- Units that do not fit (a limit in g, a mass in kg; or a plain 120 for elements in g and in kg) are reported, and
  the check stays undecided. Nothing is converted.
- With a time span, it must hold at every moment, not only at the end.

If the relationship is called something else, choose it in the attribute's editor under **Read on the elements
of**, best on the type. Without a choice it is "satisfied by", or "satisfies" drawn from the element.

A status follows a check when its formula reads it:
`if(ifempty([check], "none") = "failed", "failed", …)`. The Requirements metamodel of the
[library](Projects#metamodel-library) does so. A copy made before it had checks keeps its formula: add the
attribute and the condition to it yourself. A check names attributes by their names; when one is renamed,
Validate says that the check no longer finds it.

## Relationships between types

Drag from a side handle of one type to another to draw a relationship:

Association · Aggregation · Composition · Generalization · Dependency · Realization

A relationship between two types defines which relationships are **allowed between their
elements** in a model.

On its **Multiplicity** tab, a relationship between types can also name its two ends (**Role
names**), for example *whole* and *parts*: what each end is called, seen from the other one. The
[Ecore export](Import-and-Export) names its references after them.

On its **Styling** tab it gets a colour and a thickness, and the lines that models draw from it look the
same, unless a line is given its own. There it also gets its notation, which the models always follow:

- **Line:** solid, dashed or dotted.
- **Source end** and **Target end:** nothing, an open or filled arrow, a hollow triangle, a hollow or filled
  diamond, a hollow or filled circle, or a slash.
- **Name on the lines of models:** turn it off where the line alone says what it is, as in a fault tree. Models then
  show the name when a line is pointed at or selected. A line that was given another name keeps showing it, and
  a multiplicity or quantity stays. The metamodel itself always shows the names.

Without a choice, dashes and ends follow from the kind of relationship.

Validate checks the multiplicity for the elements of the open diagram, counting their
relationships in all of the model's diagrams (a relationship drawn in two diagrams counts once).
An element shown in a diagram without its relationships is not short of them.

**Generalization** is inheritance, drawn from the specialised type to the general one. A
specialised type inherits the general type's **allowed relationships** (an element of it may be
used wherever the general type is allowed) and its **attributes** (a new element gets them as
well as the specialised type's own; an attribute the specialised type defines itself wins). The
style is not inherited: each type has its own.

**Same as** says that two types, often from metamodels made separately, mean the same thing. An
element of one is accepted where the other is: in the allowed relationships (its multiplicity
counts once such a relationship is drawn), in a pattern's slots and in model rules. A rule for Staff
member also looks at Nurse team elements when Nurse team is Same as Staff member, and
`type = "Staff member"` holds for them. The rule reads an attribute of the other type by the one its
correspondences say is **the same**, or by one of the same name. Where there is neither (a *similar*
one is not the same), Validate says that the rule could not be checked, rather than that the value is
missing. Same as converts nothing and passes no attributes on: values keep their units, and formulas
still read each type's own attribute names.

### Attributes on relationships

A relationship can carry data of its own, such as the cost of where a process's input comes from, the
distance between a sprayer and a cake, or how well a resource fulfils a skill. Open the relationship
(double-click its line) and add attributes as on a type: any kind except Related Formula and
Stock. The value given here is the default. A Derived Formula calculates from the relationship's own
attributes and from its two ends: `source [x]` is an attribute of the element the relationship leaves,
`target [x]` one of the element it leads to.

- `[share] * source [flow]`: what goes along this branch of a splitter.
- `1 - source [purge share]`: the rest, on the other branch.
- `target [level] - source [level]`: the height a pipe climbs.

The attribute is matched by its name; when it is renamed on the element, the formula has to follow. Validate
names a relationship whose formula cannot be read or whose end lacks the attribute.

In a model, a relationship drawn with Symlit's suggestion gets these attributes, and you enter the
values in its panel. A relationship drawn before an attribute was added is offered the missing ones.

Related Formulas and rules read them: inside an aggregate or a `where`, a name is looked up on the
related element and, if it has no attribute of that name, on the relationship that leads to it. `link [x]`
always means the relationship's: `sum(link [quantity] * [mass] of "consists of")` stays right when the part
gets a `quantity` of its own.

- `sum([cost] of "comesFrom")` adds up the cost on each `comesFrom` relationship.
- `sum([quantity] * [mass] of "consists of")` takes the quantity from each relationship and the mass
  from each part. A number attribute named `quantity` also shows on the line as "×165", so one
  element can stand for many identical ones; `sum([quantity] of "consists of")` counts them.
- `sum([power] * instances of "cools")` counts them over any other relationship: `instances` is how many the
  related element stands for in the whole model, 116 for a rack its module consists of ×116.
  - It multiplies the quantities down the levels (2 axles with 2 wheels each make 4 wheels) and adds up over
    several wholes (×3 in one and ×2 in another make 5). Only compositions and aggregations count. An element
    that is part of nothing is one, and so is a part whose one relationship has no `quantity`.
  - A quantity on another kind of relationship, such as an association, is not counted. Where an element has no
    whole, the note under the formula and Validate say so: *×12 from House to Room is not counted*.
  - Part of several wholes, each relationship needs a `quantity`: without it there is no telling whether the
    wholes share one or have one each, so the value stays empty and Validate says why. A share that is counted
    in another whole already gets the quantity 0.
  - `own instances` is how many the formula's own element stands for. Where a pump stands in each of 10 racks,
    `sum([power] * instances of "cools") / own instances` is what one pump cools.
  - Under the formula, the editor lists the related elements with their number: *Rack A ×116, Rack B ×9*.
  - Rules read it too: `instances > 100`.
- `any of "is provided by" where [fulfilment degree] >= 0.8` (a rule) checks the relationships' values.

## Model rules and pattern libraries

A metamodel can carry [model rules](Patterns-Rules-and-Validation) and a library of
[patterns](Patterns-Rules-and-Validation) for the models that use it. Create a pattern with the +
next to *Patterns* in the *Diagrams* tab; it opens as a model of the metamodel, so you draw
elements of its types, not new types.

## The AI assistant

With a Gemini API key configured, the [AI metamodel assistant](AI-Assistant) can propose
types and relationships for you to review.

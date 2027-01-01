# Diagram editor

The same editor is used for metamodels and models.

## Canvas

- Each element has one handle per side; drag from a handle to draw a relationship, and let go on
  a handle of the other element or anywhere on it (it connects to the nearest handle).
- A selected relationship has a round handle at each end. Drag it along the element's edge to change where the line
  ends, or onto another element to [attach the relationship there](Models#relationships). To draw a second line from
  the same spot, click beside the selected one first.
- **Auto layout** arranges the diagram and redraws the relationships: in
  horizontal and vertical lines around the elements, attached to the sides that face where they
  go, with a place for every label. Many like elements that hang on the same elements become a
  grid with one trunk line per row; elements that hang on one element alone are listed below it.
  Four or more relationships of one kind on one element (a brewery that operates fourteen
  vessels) run as one bus: a trunk that branches off to each element, with the label shown once
  on the trunk (select a branch to see its own). A relationship from an element to itself is a
  loop beside the element with its label next to it.
  When you move an element afterwards, its relationships are drawn the ordinary way again; click
  Auto layout once more to tidy up. It can be undone like any other change.
  Without the editor: `POST /api/views/:id/layout` lays out the stored diagram and saves it
  (optional body: `direction` `"DOWN"` or `"RIGHT"`, `sizes` by element id as drawn).
- Select two or more elements to align them or to save them as a [pattern](Patterns-Rules-and-Validation).
- **Screenshot** exports the diagram as an image.

## Table view

Table view lists the elements of the diagram as rows, with their attributes as columns. Values
can be edited in place; calculated values follow at once. When a model rule tags elements, the
tags get a column too, and the filter finds elements by tag.
Click a column's heading to sort by it, again for the other way round, and a third time for the
usual order. Empty cells come last, and the order stays while you type in a value.
Under the rows of a model stands the **sum** of each number column for the rows shown, so the filter gives the
sum of a part. Values in another unit are converted; values calculated over other elements, such as a total mass,
are left out so that nothing counts twice; temperatures and percentages are not added up. Each row counts once, also where
a relationship says ×116. For a total that rules can read, relate the elements to one for the whole.
An attribute that a type got after its elements were made has a column too: a value typed there adds it to
the element, and **Add to 7** in the heading adds it to the seven elements of the diagram that lack it.
Elements without a type share their columns in the same way with the others of their kind: give the first boat a year and a
price, and the next ones have a cell for each.
**Make a type of these…** under the rows (or **Make a type of this…** in an element's panel) turns such elements into a
type of their own, such as Boat: say what they are, untick those that are something else, and the type gets the first
one's attributes. It is kept in a new metamodel, which the model then uses, or in one it uses already, together with
the relationships the elements have. They keep their values; undo takes the type off them, and the metamodel stays.
`Enter` goes to the same column of the next row, `Shift + Enter` to the one before.
**Add element** under the rows adds one of the type chosen beside it, with its name ready to be typed over, and
gives it a free place in the diagram (in a metamodel, whose rows are types, it says **Add type**, and **New model
from this metamodel** leads to where the things themselves are listed). `Enter` in the last row leads to the button, so a list of names goes in
by keyboard alone: name, `Enter`, `Enter`, next name.

[Interfaces](Models#interfaces) folded into their part have no row; the line above the table says how many there are and shows them
on a click.

**Paste rows from a spreadsheet** beside it takes a list out of Excel: copy the rows there, with their headings, and
paste them. Each row becomes a new element of the type chosen; what is in the diagram already is not changed.
- A column goes to the attribute its heading names (`mass`, `Mass [g]`), and the choice above each column changes
  that. An attribute with a value for each entry of a list has a column for each, named as in the table (`content for
  Protein`) or by the entry alone (`Protein`) when only one attribute has it. Without headings the first column is the name, and the others are the type's attributes in their order.
- A heading that no attribute has can become a **New attribute** of the elements. Where the elements' type has no
  attributes, it does so by itself.
- Numbers are read as a number field reads them, also with a unit, which is converted. A cell that cannot be read is
  marked, named below the rows, and its value stays empty.
- Undo takes all of them back at once.

## Saving

- The diagram saves itself, in the background, a moment after each change. The top right shows **Saving…** and then **All changes saved**;
  nothing has to wait for it. `Ctrl/Cmd + S` saves at once. **Undo** and the [timeline](Timeline) take changes back.
- When a save does not go through, the top right says **Not saved** and offers **Try again**. The changes stay in the diagram.
- The element and relationship panels say **Apply**: what is typed there joins the diagram then. `Enter` in the
  name field or in a value applies too. Closing a panel with `Esc`, the X or a click beside it asks first when something was
  changed; **Cancel** discards at once.
- **Sheets**, **Balance spaces**, **Lists** and **Model rules** are saved with the **Save** button of their own editor,
  apart from the diagram. They ask in the same way before typed changes are lost; rules that are not saved are also
  asked about before another diagram is opened. These changes have no undo and are no steps of the timeline.
- Coming back to a tab shows what was saved elsewhere in the meantime. Only when the diagram was changed here and
  elsewhere (another tab, or through another diagram) at the same time, a dialog lets you choose which version to keep.
- Leaving a diagram saves it first. It asks only when that did not work, or when model rules are not saved.

## Timeline

Below the canvas, the [modeling timeline](Timeline) lists every saved change as a step. Move its
marker back to see the diagram as it was, and restore an earlier state from there.

## Shortcuts

| Key | Action |
| --- | --- |
| `Ctrl/Cmd + S` | Save the diagram at once |
| `Ctrl/Cmd + Z` | Undo. Add `Shift` (or use `Ctrl + Y`) to redo |
| `Ctrl/Cmd + C` / `V` | Copy and paste the selected elements, with the relationships between them (not those that lead to others); each further paste goes one step beside the last |
| `Ctrl/Cmd + D` | Duplicate the selected elements, as copy and paste do; what was copied before stays on the clipboard |
| `Ctrl/Cmd + A` | Select all elements of the diagram |
| `F2` | Rename the selected element on its card (`Enter` confirms, `Esc` cancels) |
| `Delete` / `Backspace` | Delete the selected elements or relationships |
| Double-click | Open the editor of an element, with its name ready to be typed over, or of a relationship |
| `Shift` + drag | Select several elements with a box. `Ctrl/Cmd`-click adds one at a time. Without `Shift`, dragging the empty canvas moves the view |
| Drag from a side handle | Draw a relationship to another element, or onto empty canvas to create one there (near its start, rest a moment before letting go) |
| `Esc` | Close a menu or dialog |

The **Help** button, in the diagram and in the table, says what a type, an element and an attribute are, and shows this list together with tips for the current mode.

## Damaged diagrams

If a diagram cannot be opened as stored, a guided recovery dialog explains what is wrong and
offers to repair it.

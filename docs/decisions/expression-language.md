---
name: One expression language
description: Why formulas, conditions and model rules share one grammar, the order it is introduced in, and the rules a change to it keeps
---

**Finding (2026-12).** Three grammars had grown side by side: a formula's
value, the condition after `where`, after `has` and in `if(…)`, and a model
rule's condition. The same sentence was read in one place and refused in
another: `[a] >= [b]` in a rule but not in `if(…)`, `own [b]` in `if(…)` but
not in a rule, a calculation in a rule but not after `where` (#181, #216,
#271, #272, #287). Every new need was answered where it came up, which made
the three drift further apart.

**Decisions (2026-12-16):**
- **One grammar, one tree** (`shared/expression.ts`). A condition is an
  expression that gives yes or no. Whether an expression may stand in a place
  is checked after reading, from what it gives, not by a grammar per place.
- **`[x]` reads the element the expression is looking at**: the element a
  formula or rule belongs to, and inside an aggregate, a `where` or a `has`
  the related element. **`own [x]`** reads the element the formula or rule
  belongs to from anywhere.
- **Related elements are reached along a path of steps.** A step is a
  relationship and the condition that keeps some of its elements. Today a
  path has one step.
- **Order.** First the one grammar and one calculator, with no change to
  what existing models calculate. Paths over several relationships (#97)
  follow on that, then the further uses (relationship ends, tables, checks).
- **Open work waits.** Formula changes that were open when this started are
  rebuilt on the one grammar instead of being merged into the three.

## Rules for a change to the language

- **E1** Every formula and rule of `shared/expression.fixture.ts` keeps
  reading as the same structure. The list is what models hold, so a text in
  it is not reworded or removed to let a change pass.
- **E2** A form reads in every place or in none. What a place needs (a
  formula gives a value, a rule's condition yes or no, a Derived Formula sees
  only its own element) is one check with a message, not a second grammar.
- **E3** What prints reads back as the same structure.
- **E4** A name in the text (an attribute, a relationship, a text in quotes)
  keeps where it stands, so that renaming can rewrite the text.
- **E5** A mistake is answered with what is wrong and how it is written
  instead, in the words of the model, not of the grammar.

The reader is introduced in two steps: first next to the three readers, with
a test that it reads every text of the fixture as they do
(`shared/expression.test.ts`); then formulas, conditions and rules are
switched over to it and the three are removed.

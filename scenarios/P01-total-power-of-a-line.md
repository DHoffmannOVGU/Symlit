# P01 Total power of a small production line

## Who
Production engineer, 41, in a mid-sized plant. Lives in Excel and PowerPoint, has drawn a few charts in Visio.
Has never used a modelling tool for systems and does not know the vocabulary of one. Impatient with
software that needs reading first, but not careless.

## Goal
"A colleague said this tool lets me draw how our line is put together and calculate with it. Our packaging
line has three machines: a filler (4 kW), a capper (1.5 kW) and a labeller (0.8 kW). I want a picture of the
line with its three machines, each showing or holding its power, and I want the tool to work out the total for
the line, not me. Then I want to change the filler to 5 kW and see the total follow. I'll need it again
tomorrow, so it has to still be there when I come back."

## Given
A fresh Symlit with its demo project, opened for the first time.

## Then
- A model holds a line and three machines, connected, with 5, 1.5 and 0.8 kW as numbers.
- The line's total is calculated (7.3 kW), not typed.
- Both are still there after the tab was closed and opened again.
- The person saw the total on the screen without help.

## Covers
First run, metamodel and model as two steps, number attributes with units, Related Formula, saving.

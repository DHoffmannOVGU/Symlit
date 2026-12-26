<!-- Written by e2e/guides (scenario load-a-trailer). Change the guide there, then run: npm run guides -->
# Tutorial: Will it all fit on the trailer?

> I have rented a trailer that may carry 600 kg. Can it take everything I want to load, and if not, what do I leave behind? If I change my mind about something, I do not want to add it all up again.

About 15 minutes. Afterwards you can:

- build a small metamodel and a model from an empty project;
- let Symlit add up a value over related elements;
- write a rule once that checks every trailer you will ever load.

[![Watch the video of this tutorial](images/tutorial-load-a-trailer-video.png)](https://github.com/DHoffmannOVGU/Symlit/blob/main/docs/wiki/videos/tutorial-load-a-trailer.mp4)

Click the picture to watch the whole tutorial (2 minutes, no sound), or follow the steps below.

You build this from an empty project. Words in bold are on your screen, to click or to look for, and text `like this` is what you type. If you have never opened Symlit, [start it](Getting-Started) first.

## 1. Say what kinds of things there are

Before listing the piano and the books, tell Symlit that there are *items*, which have a mass, and *trailers*, which carry them. This small vocabulary is called a *metamodel*. It takes a few minutes once, and every later move can use it again.

1. In the project list click **New project**. Leave **Metamodel** chosen.

2. Name it `Trailer types` and click **Create metamodel**.

3. On the left, click **Object**. A card named **New Object 1** appears.

4. Double-click the card and change its name to `Item`.

5. Click **Add attribute**. Name it `mass`, and under **Unit** pick **kg**.

![The New attribute dialog with the name mass and the unit kg](images/tutorial-load-a-trailer-attribute.png)

6. Click **Add attribute** in the dialog, then **Apply** at the bottom of the panel.

7. Click **Object** again and name the new card `Trailer`. Give it an attribute `max load`, also in **kg**, and click **Apply**.

## 2. Say that a trailer carries items

1. Drag the *Item* card to the right, so that there is room between the two cards.

2. Move the mouse over *Trailer*. Small circles appear on its edges. Drag from the right circle to the *Item* card and let go. An arrow connects the two.

3. Double-click the arrow, type `carries` under **Label** and click **Apply**.

**You should see:** *Trailer* carries *Item*, read along the arrow.

![Two cards, Trailer and Item, joined by an arrow labelled carries](images/tutorial-load-a-trailer-metamodel.png)

## 3. Let the trailer add up its load

This is the sum you would otherwise do again after every change. You write it once, for trailers in general.

1. Double-click *Trailer* and click **Add attribute**. Name it `load`.

2. Change **Type** from **Number** to **Related Formula**.

3. Under **Formula over related elements** type `sum([mass] of "carries")`.

Read it aloud: the sum of the mass of everything this trailer "carries".

![The attribute load with the formula sum of mass of carries](images/tutorial-load-a-trailer-formula.png)

4. Click **Add attribute**, then **Apply**.

## 4. Write the rule

A trailer is overloaded when its load is above its max load. Symlit can watch for that.

1. Click **Save** at the top right.

2. On the left click **Model rules**, then **Add rule**.

3. Replace **New descriptor rule** with `Overloaded`.

4. In the line below the name, type `for Trailer where [load] > [max load]`.

5. Next to **Then** choose **report an issue**, and type the message `Too much on this trailer`.

6. Click **Save** in the panel.

![The rule Overloaded: for Trailer where load is above max load, report an issue](images/tutorial-load-a-trailer-rule.png)

## 5. Now the real trailer

The vocabulary is done. The trailer you rented and the things you own go into a project of their own, a *model*.

1. At the bottom left click **All projects**, then **New project**, and choose **Model**.

2. Name it `Moving day`. Under **Types from** pick **Trailer types**, then click **Create model**.

**You should see:** *Item* and *Trailer* on the left. These are the types you defined, ready to use.

3. Drag **Trailer** from the left into the drawing area, near its left edge. Double-click the new card, name it `Rented trailer`, give **max load** the value `600` and click **Apply**.

4. Drag **Item** to a free place on the right. Double-click it, name it `Piano`, give **mass** the value `230` and click **Apply**.

5. Drag from the right circle of *Rented trailer* to *Piano*. Symlit suggests **carries**, because that is what your metamodel allows between the two. Click the tick to accept.

6. Do the same for the other things: `Washing machine` with `75`, `Wardrobe` with `140` and `Books` with `180`.

7. Click **Save** at the top right.

![Rented trailer with four arrows to Piano, Washing machine, Wardrobe and Books](images/tutorial-load-a-trailer-model.png)

## 6. Ask the question

1. Click **Validate** above the drawing area.

**You should see:** **1 issue in this diagram**: too much on this trailer. *Rented trailer* has a red frame.

![Validate reports one issue and marks the rented trailer in red](images/tutorial-load-a-trailer-issue.png)

2. Close the message with its cross, then click **Table** to see the figures.

**You should see:** A *load* of 625 for *Rented trailer*, next to its *max load* of 600. You are 25 kg over.

## 7. Leave something behind

The piano has to come along. Books are easy to split: a third of them can go by car.

1. In the table, in the row *Books*, change the **mass** to `120`.

**You should see:** The *load* of *Rented trailer* is now 565. You did not add anything up.

![The table of elements: Rented trailer has a max load of 600 and a load of 565](images/tutorial-load-a-trailer-table.png)

2. Click **Save**, go back to **Diagram** and click **Validate** again.

**You should see:** No issues in this diagram. The trailer can take everything but a third of the books.

## What you built, and why it is in two parts

*Trailer types* holds what is true of any trailer: it carries items, its load is their sum, and the load must not exceed the maximum. *Moving day* holds this one trailer and these four things. That is why the rule found the problem although you never wrote a rule about the rented trailer.

**Think first:** your neighbour lends you a second trailer. What do you have to add to *Trailer types*?

<details><summary>Answer</summary>Nothing. It is another trailer, so it goes into *Moving day*. It adds up its own load and is checked by the same rule.</details>

## On your own

Add the neighbour's trailer, which may carry 350 kg. Add a sofa of 90 kg and a fridge of 65 kg, and put them on it together with the books you left behind (60 kg). Then find out how much room is left. There are no steps for this one.

<details><summary>Check yourself</summary>The second trailer's load is 215 kg, so 135 kg are left. The first trailer still carries 565 kg, and Validate finds no issues.</details>

## Where to go next

[Metamodels](Metamodels) explains attributes and formulas in full, and [Patterns, rules and validation](Patterns-Rules-and-Validation) covers what else a rule can say.

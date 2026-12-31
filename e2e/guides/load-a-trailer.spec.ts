import { expect } from "@playwright/test";
import { guide } from "../support/guide";
import { card, connect, openRelationship, tableCell, waitForStillCanvas } from "../support/tutorial";

guide(
  {
    scenario: "load-a-trailer",
    page: "Tutorial-Load-a-Trailer",
    title: "Tutorial: Will it all fit on the trailer?",
    minutes: 15,
    learn: [
      "build a small metamodel and a model from an empty project;",
      "let Symlit add up a value over related elements;",
      "write a rule once that checks every trailer you will ever load.",
    ],
    projects: ["Trailer types", "Moving day"],
    video: "2 minutes",
  },
  async (g) => {
    const { page } = g;
    const panel = page.getByTestId("node-attribute-panel");
    const attribute = page.getByTestId("attribute-editor-dialog");
    const canvas = page.getByTestId("diagram-canvas-region");
    const nameField = page.getByTestId("input-node-label");
    const applyElement = async () => {
      await g.click(page.getByTestId("button-save-attributes"));
      await expect(panel).toBeHidden();
    };
    const open = async (name: string) => {
      await waitForStillCanvas(page);
      await card(page, name).first().dblclick();
      await expect(panel).toBeVisible();
      await g.look();
    };
    /** Clicks an empty spot, so that pictures show the diagram without the selection's handles. */
    const deselect = () => page.locator(".react-flow__pane").click({ position: { x: 300, y: 590 } });
    const save = async () => {
      await g.click(page.getByTestId("button-save-diagram-header"));
      // The button is disabled while saving, too. "Saved" arriving after Validate would replace its result.
      await expect(page.getByTestId("diagram-save-status")).toHaveText("All changes saved");
    };
    const kilograms = async () => {
      await g.click(attribute.getByText("No unit"));
      await page.keyboard.type("kg");
      await g.click(page.getByRole("option", { name: "kg kilogram" }));
    };
    const drag = async (name: string, dx: number, dy: number) => {
      await waitForStillCanvas(page);
      const box = (await card(page, name).first().boundingBox())!;
      const [x, y] = [box.x + box.width / 2, box.y + box.height * 0.7];
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + dx, y + dy, { steps: 12 });
      await page.mouse.up();
    };
    /** Drags a type from the palette to a spot in the drawing area, then names it and gives it values. */
    const addElement = async (type: string, name: string, values: Record<string, string>, at: { x: number; y: number }) => {
      await page.locator('[data-testid^="button-insert-referenced-class-"]', { hasText: type }).dragTo(canvas, { targetPosition: at });
      await open(`New ${type}`);
      await g.type(nameField, name);
      for (const [field, value] of Object.entries(values)) await g.type(panel.getByLabel(field, { exact: true }), value);
      await applyElement();
    };
    const places = [122, 262, 402, 540].map((y) => ({ x: 650, y }));
    /** Draws the arrow from a trailer to an item and accepts the relationship Symlit suggests. */
    const load = async (item: string, trailer = "Rented trailer") => {
      await connect(page, trailer, "right", item, "left");
      const tick = page.locator('[aria-label^="Confirm metamodel relationship"]');
      await expect(tick).toBeVisible();
      await g.look();
      await tick.click();
      await expect(tick).toHaveCount(0);
    };

    g.say(`You build this from an empty project. Words in bold are on your screen, to click or to look for, and text \`like this\` is what
      you type. If you have never opened Symlit, [start it](Getting-Started) first.`);

    g.section(
      "1. Say what kinds of things there are",
      `Before listing the piano and the books, tell Symlit that there are *items*, which have a mass, and
      *trailers*, which carry them. This small vocabulary is called a *metamodel*. It takes a few minutes
      once, and every later move can use it again.`,
    );
    await page.goto("/projects");
    await g.step("In the project list click **New project** and choose **Metamodel**.", async () => {
      await g.click(page.getByTestId("button-new-project").first());
      await g.click(page.getByRole("dialog").getByRole("radio", { name: "Metamodel", exact: true }));
    });
    await g.step("Name it `Trailer types` and click **Create metamodel**.", async () => {
      await g.type("Name", "Trailer types");
      await g.click("Create metamodel");
      await expect(page).toHaveURL(/\/view\/\d+$/);
    });
    await g.step("On the left, click **Object**. A card named **New Object 1** appears.", async () => {
      await g.click(page.getByTestId("button-create-sidebar-partdef"));
      await expect(card(page, "New Object 1")).toBeVisible();
    });
    await g.step("Double-click the card and change its name to `Item`.", async () => {
      await open("New Object 1");
      await g.type(nameField, "Item");
    });
    await g.step("Click **Add attribute**. Name it `mass`, and under **Unit** pick **kg**.", async () => {
      await g.click(panel.getByTestId("button-add-attribute"));
      await g.type(attribute.getByLabel("Name", { exact: true }), "mass");
      await kilograms();
    });
    await g.picture("attribute", "The New attribute dialog with the name mass and the unit kg", { of: attribute });
    await g.step("Click **Add attribute** in the dialog, then **Apply** at the bottom of the panel.", async () => {
      await g.click(page.getByTestId("button-attribute-done"));
      await applyElement();
    });
    await g.step(
      `Click **Object** again and name the new card \`Trailer\`. Give it an attribute \`max load\`, also in **kg**,
      and click **Apply**.`,
      async () => {
        await g.click(page.getByTestId("button-create-sidebar-partdef"));
        await open("New Object");
        await g.type(nameField, "Trailer");
        await g.click(panel.getByTestId("button-add-attribute"));
        await g.type(attribute.getByLabel("Name", { exact: true }), "max load");
        await kilograms();
        await g.click(page.getByTestId("button-attribute-done"));
        await applyElement();
      },
    );

    g.section("2. Say that a trailer carries items");
    await g.step("Drag the *Item* card to the right, so that there is room between the two cards.", async () => {
      const [item, trailer] = await Promise.all(["Item", "Trailer"].map((name) => card(page, name).first().boundingBox()));
      await drag("Item", 340, trailer!.y - item!.y);
    });
    await g.step(
      `Move the mouse over *Trailer*. Small circles appear on its edges. Drag from the right circle to the *Item*
      card and let go. An arrow connects the two.`,
      async () => {
        await connect(page, "Trailer", "right", "Item", "left");
        await expect(page.locator(".react-flow__edge")).toHaveCount(1);
      },
    );
    await g.step("Double-click the arrow, type `carries` under **Label** and click **Apply**.", async () => {
      await openRelationship(page);
      await g.type(page.getByTestId("edge-attribute-panel").getByLabel("Label", { exact: true }), "carries");
      await g.click(page.getByTestId("button-save-edge"));
    });
    await deselect();
    await g.see("*Trailer* carries *Item*, read along the arrow.", () =>
      expect(page.locator(".react-flow__edgelabel-renderer")).toContainText("carries"),
    );
    await g.picture("metamodel", "Two cards, Trailer and Item, joined by an arrow labelled carries", { of: canvas });

    g.section(
      "3. Let the trailer add up its load",
      "This is the sum you would otherwise do again after every change. You write it once, for trailers in general.",
    );
    await g.step("Double-click *Trailer* and click **Add attribute**. Name it `load`.", async () => {
      await open("Trailer");
      await g.click(panel.getByTestId("button-add-attribute"));
      await g.type(attribute.getByLabel("Name", { exact: true }), "load");
    });
    await g.step("Change **Kind** from **Number** to **Related Formula**.", () =>
      g.choose(attribute.getByRole("combobox").first(), "Related Formula"),
    );
    await g.step('Under **Formula over related elements** type `sum([mass] of "carries")`.', () =>
      g.type(attribute.locator('[data-testid^="input-attr-formula-"]'), 'sum([mass] of "carries")'),
    );
    g.say('Read it aloud: the sum of the mass of everything this trailer "carries".');
    await g.picture("formula", "The attribute load with the formula sum of mass of carries", { of: attribute });
    await g.step("Click **Add attribute**, then **Apply**.", async () => {
      await g.click(page.getByTestId("button-attribute-done"));
      await applyElement();
    });

    g.section("4. Write the rule", "A trailer is overloaded when its load is above its max load. Symlit can watch for that.");
    await g.step("Click **Save** at the top right.", save);
    await g.step("On the left click **Model rules**, then **Add rule**.", async () => {
      await g.click(page.getByTestId("button-model-rules"));
      await g.click(page.getByTestId("button-add-rule"));
    });
    const rules = page.getByTestId("model-rules-panel");
    await g.step("Replace **New rule** with `Overloaded`.", () => g.type(rules.getByLabel("Rule name").last(), "Overloaded"));
    await g.step("In the line below the name, type `for Trailer where [load] > [max load]`.", () =>
      g.type(rules.getByTestId("rule-text").last(), "for Trailer where [load] > [max load]"),
    );
    await g.step("Next to **Then** choose **report an issue**, and type the message `Too much on this trailer`.", async () => {
      await g.choose(rules.getByRole("combobox").last(), "report an issue");
      await g.type(rules.getByPlaceholder("Issue message (optional)").last(), "Too much on this trailer");
    });
    await g.step("Click **Save** in the panel.", async () => {
      await g.click(page.getByTestId("button-save-rules"));
      await expect(page.getByText("Model rules saved").first()).toBeVisible();
    });
    await g.picture("rule", "The rule Overloaded: for Trailer where load is above max load, report an issue", { of: rules });

    g.section(
      "5. Now the real trailer",
      "The vocabulary is done. The trailer you rented and the things you own go into a project of their own, a *model*.",
    );
    await g.step("At the bottom left click **All projects**, then **New project**, and choose **Model**.", async () => {
      await g.click(page.getByRole("link", { name: "All projects" }));
      await g.click(page.getByTestId("button-new-project").first());
      await g.click(page.getByRole("dialog").getByRole("radio", { name: "Model", exact: true }));
    });
    await g.step("Name it `Moving day`. Under **Types from** pick **Trailer types**, then click **Create model**.", async () => {
      await g.type("Name", "Moving day");
      await g.choose(page.getByTestId("select-based-on"), "Trailer types");
      await g.click("Create model");
      await expect(page).toHaveURL(/\/view\/\d+$/);
    });
    await g.see("*Item* and *Trailer* on the left. These are the types you defined, ready to use.", async () => {
      await expect(page.locator('[data-testid^="button-insert-referenced-class-"]')).toHaveCount(2);
    });
    await g.step(
      `Drag **Trailer** from the left into the drawing area, near its left edge. Double-click the new card, name it
      \`Rented trailer\`, give **max load** the value \`600\` and click **Apply**.`,
      () => addElement("Trailer", "Rented trailer", { "max load value": "600" }, { x: 120, y: 330 }),
    );
    await g.step(
      `Drag **Item** to a free place on the right. Double-click it, name it \`Piano\`, give **mass** the value \`230\`
      and click **Apply**.`,
      () => addElement("Item", "Piano", { "mass value": "230" }, places[0]),
    );
    await g.step(
      `Drag from the right circle of *Rented trailer* to *Piano*. Symlit suggests **carries**, because that is what your
      metamodel allows between the two. Click the tick to accept.`,
      () => load("Piano"),
    );
    await g.step(
      `Do the same for the other things: \`Washing machine\` with \`75\`, \`Wardrobe\` with \`140\` and \`Books\` with
      \`180\`.`,
      async () => {
        for (const [index, [name, mass]] of [["Washing machine", "75"], ["Wardrobe", "140"], ["Books", "180"]].entries()) {
          await addElement("Item", name, { "mass value": mass }, places[index + 1]);
          await load(name);
        }
      },
      { speed: 3 },
    );
    await g.step("Click **Save** at the top right.", save);
    await deselect();
    await g.picture("model", "Rented trailer with four arrows to Piano, Washing machine, Wardrobe and Books", { of: canvas });

    g.section("6. Ask the question");
    await g.step("Click **Validate** above the drawing area.", () => g.click(page.getByTestId("button-toolbar-validate")));
    const issues = page.getByTestId("validation-results");
    await g.see("**1 issue in this diagram**: too much on this trailer. *Rented trailer* has a red frame.", async () => {
      await expect(issues).toContainText("1 issue in this diagram");
      await expect(issues).toContainText("Too much on this trailer");
    });
    await g.picture("issue", "Validate reports one issue and marks the rented trailer in red", { of: canvas, mark: [issues] });
    await g.step("Close the message with its cross, then click **Table** to see the figures.", async () => {
      await g.click("Close validation issues");
      await g.click(page.getByTestId("button-toolbar-table"));
    });
    await g.see("A *load* of 625 for *Rented trailer*, next to its *max load* of 600. You are 25 kg over.", () =>
      expect(tableCell(page, "Rented trailer", "load")).toContainText("625"),
    );

    g.section("7. Leave something behind", "The piano has to come along. Books are easy to split: a third of them can go by car.");
    await g.step("In the table, in the row *Books*, change the **mass** to `120`.", () =>
      g.type(tableCell(page, "Books", "mass").locator("input"), "120"),
    );
    await g.see("The *load* of *Rented trailer* is now 565. You did not add anything up.", () =>
      expect(tableCell(page, "Rented trailer", "load")).toContainText("565"),
    );
    await g.picture("table", "The table of elements: Rented trailer has a max load of 600 and a load of 565", {
      mark: [tableCell(page, "Rented trailer", "load")],
    });
    await g.step("Click **Save**, go back to **Diagram** and click **Validate** again.", async () => {
      await save();
      await g.click(page.getByTestId("button-toolbar-graph"));
      await g.click(page.getByTestId("button-toolbar-validate"));
    });
    await g.see("No issues in this diagram. The trailer can take everything but a third of the books.", () =>
      expect(page.getByText(/no issues in this diagram/i).first()).toBeVisible(),
    );

    await g.endVideo();

    g.section("What you built, and why it is in two parts");
    g.say(`*Trailer types* holds what is true of any trailer: it carries items, its load is their sum, and the load must
      not exceed the maximum. *Moving day* holds this one trailer and these four things. That is why the rule
      found the problem although you never wrote a rule about the rented trailer.`);
    g.say(`**Think first:** your neighbour lends you a second trailer. What do you have to add to *Trailer types*?`);
    g.say(`<details><summary>Answer</summary>Nothing. It is another trailer, so it goes into *Moving day*. It adds
      up its own load and is checked by the same rule.</details>`);

    g.section(
      "On your own",
      `Add the neighbour's trailer, which may carry 350 kg. Add a sofa of 90 kg and a fridge of 65 kg, and put them on
      it together with the books you left behind (60 kg). Then find out how much room is left. There are no steps for this one.`,
    );
    g.say(`<details><summary>Check yourself</summary>The second trailer's load is 215 kg, so 135 kg are left. The first
      trailer still carries 565 kg, and Validate finds no issues.</details>`);
    g.section("Where to go next");
    g.say(`[Metamodels](Metamodels) explains attributes and formulas in full, and
      [Patterns, rules and validation](Patterns-Rules-and-Validation) covers what else a rule can say.`);

    // The answer is kept (the scenario's last outcome), and so is what "On your own" promises.
    await page.reload();
    await g.click(page.getByTestId("button-toolbar-table"));
    await expect(tableCell(page, "Rented trailer", "load")).toContainText("565");
    await g.click(page.getByTestId("button-toolbar-graph"));
    await expect(card(page, "Rented trailer")).toBeVisible();
    await page.getByRole("button", { name: "Zoom Out" }).click();
    await page.getByRole("button", { name: "Zoom Out" }).click();
    await waitForStillCanvas(page);
    await addElement("Trailer", "Neighbour's trailer", { "max load value": "350" }, { x: 80, y: 540 });
    for (const [index, [name, mass]] of [["Sofa", "90"], ["Fridge", "65"], ["More books", "60"]].entries()) {
      await addElement("Item", name, { "mass value": mass }, { x: 830, y: 150 + index * 150 });
      await load(name, "Neighbour's trailer");
    }
    await g.click(page.getByTestId("button-toolbar-table"));
    await expect(tableCell(page, "Neighbour's trailer", "load")).toContainText("215");
    await expect(tableCell(page, "Rented trailer", "load")).toContainText("565");
  },
);

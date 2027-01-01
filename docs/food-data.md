# Food data

The figures behind every calorie total are in [`packages/domain/src/foods.json`](../packages/domain/src/foods.json), generated from a reviewed list, [`scripts/food-facts/foods.ts`](../scripts/food-facts/foods.ts). Edit the list, never the JSON.

## Sources

- **USDA FoodData Central, SR Legacy (April 2018).** Most entries take their per 100 g figures, and many their piece and volume weights, from this dataset, and keep its `fdcId` and description. The U.S. Department of Agriculture publishes FoodData Central in the public domain under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) and asks to be named as the source: U.S. Department of Agriculture, Agricultural Research Service, FoodData Central, [fdc.nal.usda.gov](https://fdc.nal.usda.gov/).
- **Typical values.** Foods that USDA does not list, mostly Ukrainian dairy, grains and preserves, carry figures written by hand from the usual label of the product. Their source reads `Typical`, and a total that uses them is marked approximate.
- **Weights.** A piece or millilitre weight that USDA does not give is written in the list by hand.
- **Edible share of foods sold with bones**, applied to a weight a line states. For a whole chicken, duck and goose it is USDA's portion "yield from 1 lb ready-to-cook" divided by a pound (0.61, 0.63, 0.71). For chicken thigh (0.8), drumstick (0.66), leg (0.72), wing (0.52), rabbit (0.72), pork ribs (0.7) and beef shank (0.6) it is a typical value written by hand. A line that says "boneless" or "без кісток" is counted whole.

## Estimates

A food the list lacks is estimated by the model and kept in the database, not in the list ([architecture](ARCHITECTURE.md#packagesdomain)). To see which foods are worth adding to the list, run `pnpm foods:gaps` with `DATABASE_URL`, or `docker compose exec api node src/main.ts food-gaps` on the server. `pnpm foods:eval` asks the configured model for 30 foods the list lacks and prints what code accepts.

## Building the file

1. Download [the SR Legacy CSV files](https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_sr_legacy_food_csv_2018-04.zip) and unpack them into an empty directory outside the repository.
2. Run `node scripts/food-facts/build.ts <that directory>`.
3. Run `pnpm foods:coverage`, which says how many of the most common ingredient names are known, and `pnpm check`.

## Adding or changing a food

- A name must mean the same state of the food as the figures: raw or cooked, dry or boiled, with or without skin. When unsure, leave the name out, since a missing figure is visible and a wrong one is not.
- A name that leaves the variety open goes in `assumed`, which makes totals approximate.
- The tests check that every entry's energy agrees with its protein, fat and carbohydrate, and list the exceptions (fibre, alcohol and the like) by name.

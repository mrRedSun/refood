# Food data

The figures behind every calorie total are in [`packages/domain/src/foods.json`](../packages/domain/src/foods.json), generated from a reviewed list, [`scripts/food-facts/foods.ts`](../scripts/food-facts/foods.ts). Edit the list, never the JSON.

## Sources

- **USDA FoodData Central, SR Legacy (April 2018).** Most entries take their per 100 g figures, and many their piece and volume weights, from this dataset, and keep its `fdcId` and description. The U.S. Department of Agriculture publishes FoodData Central in the public domain under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) and asks to be named as the source: U.S. Department of Agriculture, Agricultural Research Service, FoodData Central, [fdc.nal.usda.gov](https://fdc.nal.usda.gov/).
- **Typical values.** Foods that USDA does not list, mostly Ukrainian dairy, grains and preserves, carry figures written by hand from the usual label of the product. Their source reads `Typical`.
- **Weights.** A piece or millilitre weight that USDA does not give is written in the list by hand.

## Building the file

1. Download [the SR Legacy CSV files](https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_sr_legacy_food_csv_2018-04.zip) and unpack them into an empty directory outside the repository.
2. Run `node scripts/food-facts/build.ts <that directory>`.
3. Run `pnpm foods:coverage`, which says how many of the most common ingredient names are known, and `pnpm check`.

## Adding or changing a food

- A name must mean the same state of the food as the figures: raw or cooked, dry or boiled, with or without skin. When unsure, leave the name out, since a missing figure is visible and a wrong one is not.
- A name that leaves the variety open goes in `assumed`, which makes totals approximate.
- The tests check that every entry's energy agrees with its protein, fat and carbohydrate, and list the exceptions (fibre, alcohol and the like) by name.

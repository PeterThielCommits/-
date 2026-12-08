# Сид

Единственный источник данных демо — детерминированный генератор
[`apps/web/src/data/generator.ts`](../../apps/web/src/data/generator.ts), PRNG `mulberry32(seed=42)`.

```bash
cd apps/web
npm run generate:data   # → ../../data/synthetic/*.csv + meta.json
npm run seed            # CSV → БД (идемпотентно)
npm run seed:reset      # пересоздать данные в БД
```

Почему сид живёт в приложении, а не здесь: он использует тот же TypeScript-генератор, что и
экспорт CSV, поэтому «данные в репозитории» и «данные в БД» физически не могут разойтись.
Подробнее — [`../README.md`](../README.md) и [`../../docs/data-dictionary.md`](../../docs/data-dictionary.md).

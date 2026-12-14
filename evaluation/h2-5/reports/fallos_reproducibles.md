# H2.5 — Fallos reproducibles (split calibración, 4 fotos, 26 consultas)

Conjunto chico para la demo: no es una tasa general de precisión. No se modificó el motor. Las 4 fotos de evaluación no se usaron (ni siquiera como índice de búsqueda).

## Cómo reproducir todo
```sh
# desde la raíz del repo ogproof (Node >= 24; yo lo corrí en Node 22 y funcionó)
npm ci
npm run eval -- --dataset <carpeta>/dataset.json --policy <carpeta>/policy.json --out <carpeta>/results
```
Salida: `results/report.html`, `report.json`, `regions.csv`. Política: la de ejemplo de docs/evaluation.md (sin calibrar).

## Fallos
| # | Caso | Esperado | Obtenido | Archivo | Reproducir |
|---|------|----------|----------|---------|-----------|
| F1 | foto01_IAcontenido (edición de IA, PNG 1086×1448) | referencia foto01 recuperada | `missing`: distancia global 11 > globalMaxHamming 10 (le gana por 1) | variants/foto01_IAcontenido.png | `report.json` → queries[id=foto01_IAcontenido].retrieval; `regions.csv` filtrar query_id |
| F2 | foto01_recomp (JPEG q70, 1600 px) | sin alertas | 7 regiones marcadas por estructura (Hamming 14–19 > 12; color ≤1), todas en las regiones 0–11 (fila superior) | variants/foto01_recomp.jpg | `regions.csv` filtrar `query_id=foto01_recomp, region_outcome=false_flag` |
| F3 | foto01_escala (50 %, q95) | sin alertas | 1 región marcada (región 4, Hamming 13) | variants/foto01_escala.jpg | idem con `foto01_escala` |
| F4 | ediciones de color no detectadas | marcar la zona editada | color (LAB a+30/b−30): 9 de 22 regiones con recuadro marcadas; las no marcadas tienen color medio ≤ 12 (umbral actual) | variants/foto0X_color.jpg | `regions.csv`, `variant=color, region_outcome=missed` |
| F5 | ediciones de contenido (parche copiado) no detectadas | marcar la zona | 12 de 27 regiones con recuadro | variants/foto0X_contenido.jpg | `variant=contenido, region_outcome=missed` |

Nota F4/F5: "missed" cuenta cualquier región que toque el recuadro con área positiva, incluidas las del borde con poca superficie editada, que casi no cambian. Subestima la detección real: conviene medir con fracción editada ≥ 0,5 (etiqueta de la plantilla).

## Resultados del runner (calibración)
- Recuperación: 25 de 26 correctas, 1 missing (F1), 0 wrong, 0 ambiguas.
- Falsas alertas en imágenes sin edición: 2 de 12 consultas (foto01_recomp, foto01_escala).
- Localización: 8 de 8 imágenes editadas con al menos un acierto; regiones editadas 21 acertadas / 28 no; regiones sanas marcadas en imágenes editadas: 0 de 463.
- Distancia global: misma foto 0–11; otras fotos 27–38 (hay brecha clara con umbral 10).

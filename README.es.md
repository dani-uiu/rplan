# rplan

**Planificador de proyectos, gratis en tu navegador. Planea tu proyecto y entiende cada fecha.**

[English](README.md) · [Sitio web](https://rplan.daniui.dev/es/) · [Primeros pasos](docs/guide/getting-started.es.md) · [Novedades (en inglés)](CHANGELOG.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="web/static/media/gantt-es-dark.webp">
  <img src="web/static/media/gantt-es-light.webp" alt="rplan con el plan de la reforma de una biblioteca: una tabla de tareas, sus barras en un diagrama de Gantt y la ruta crítica en naranja">
</picture>

Con rplan planeas proyectos en un diagrama de Gantt. Calcula las fechas según los vínculos, los calendarios y las personas, y te explica por qué cada tarea cae en ese día. También calcula qué probabilidad tienes de terminar a tiempo y te deja comparar soluciones antes de aplicarlas. Abre archivos de Microsoft Project (en XML), ProjectLibre, Excel, Primavera P6 y GanttProject. Cada proyecto se guarda como un archivo de texto que puedes abrir con cualquier editor.

Es un solo programa pequeño escrito en Rust: una aplicación de escritorio para Windows, macOS y Linux, una línea de comandos y una versión que funciona por completo dentro del navegador. La interfaz está en español y en inglés.

## Pruébalo ahora

**[Abre rplan en el navegador](https://rplan.daniui.dev/app/?sample)** con un plan de ejemplo. No necesitas cuenta y tus proyectos no se suben a ningún servidor: todo se calcula y se guarda en tu navegador.

## Instalación

La versión web completa es gratis y no necesita instalación. Si quieres la aplicación de escritorio, puedes compilarla tú sin costo, también para el trabajo. Los instaladores listos para Windows, macOS y Linux se venderán en un pago único; todavía no están a la venta.

### Compilarlo

Necesitas [Rust](https://rustup.rs) 1.82 o más nuevo.

```
git clone https://github.com/dani-uiu/rplan.git
cd rplan
cargo install --path .
rplan install
```

`cargo install` compila el programa y lo deja en tu `PATH`. `rplan install` lo añade al menú de programas y hace que los archivos `.plan` se abran con doble clic, solo para tu usuario y sin permisos de administrador. `rplan uninstall` lo deshace y no toca tus proyectos. [Más sobre la instalación y cómo comprobar una descarga](docs/guide/installing.md) (en inglés).

| Sistema | Qué necesita |
|---|---|
| Windows 10 u 11 | Nada más. La ventana usa WebView2, que viene con Windows; si falta, rplan se abre en Edge o Chrome. |
| macOS 11 o más nuevo | Nada más. Para tener una aplicación completa, ejecuta `sh scripts/macos-app.sh` en lugar de `rplan install` y arrastra `rplan` del `.dmg` que crea a Aplicaciones. |
| Linux | Chrome, Chromium o Edge para tener ventana propia. Si no, se abre en tu navegador. |

## Un recorrido de 60 segundos

```
rplan demo ejemplo.plan
rplan app ejemplo.plan
```

1. **Escribe una tarea.** Presiona <kbd>N</kbd> y escribe el nombre. La tabla funciona como una hoja de cálculo: las flechas mueven, escribir reemplaza y <kbd>Enter</kbd> confirma.
2. **Vincúlala.** Escribe el número de otra tarea en **Después de**, o arrastra el ○ del final de una barra hasta otra.
3. **Muévela.** Arrastra una barra. Si la tarea depende de otra, tú decides si conservas el vínculo o fijas la fecha.
4. **Revisa por qué cae en esa fecha.** Presiona <kbd>W</kbd> y rplan te muestra qué la decide, tarea por tarea.
5. **Reparte el trabajo.** Presiona <kbd>5</kbd> para ver las tareas y el tiempo disponible de cada persona, y arrastra una tarea a alguien más.
6. **Abre el Resumen.** Presiona <kbd>G</kbd> y luego <kbd>O</kbd> para ver la fecha de fin, los problemas y cómo resolverlos.

<kbd>Ctrl</kbd>+<kbd>Z</kbd> deshace cualquier cosa, <kbd>Ctrl</kbd>+<kbd>K</kbd> encuentra cualquier comando y <kbd>?</kbd> muestra los atajos.

## La guía

[Primeros pasos](docs/guide/getting-started.es.md) está en español. El resto de [la guía](docs/guide/README.md) está en inglés: la tabla y todos los atajos, personas, seguimiento, riesgo y escenarios, reportes, formatos y línea de comandos.

## El archivo

Una línea por ajuste, persona o tarea. Dos espacios de sangría hacen una subtarea.

```text
project Biblioteca Ribera
start 2027-01-11
holiday 2027-03-26 Viernes Santo
resource Elena | rate 58 | group Obra
resource Mateo | rate 62 | group Obra
# id | nombre | duración | predecesoras | personas | % de avance | atributos
task 1 | Obra |
  task 2 | Muros y techo | 8d | | Mateo | 50 | est=7d/8d/12d
  task 3 | Pintura | 5d | 2 | Elena
  task 4 | Piso de roble | 5d | 3FS+1d | Mateo[50%] | | deadline=2027-02-26
task 5 | Reapertura | 0 | 4
```

Como es texto, puedes guardarlo en Git junto a tu proyecto y ver qué cambió en cada versión. [El formato completo (en inglés)](docs/guide/plan-format.md).

## Privacidad

No hay cuenta, ni rastreo, ni un servidor que reciba los planes.

- **En el escritorio**, los proyectos son archivos en tus carpetas. La aplicación solo acepta conexiones de tu propia computadora (`127.0.0.1`).
- **En el navegador**, los proyectos se quedan en ese navegador o en un archivo de tu disco que tú eliges. Funciona sin conexión después de la primera visita. Si borras los datos del navegador, también se borran los proyectos que solo estén ahí, así que guarda una copia.
- **Los enlaces a un plan** llevan el plan entero después del `#`, la parte de la dirección que los navegadores no envían. Quien tenga el enlace puede leerlo todo.

Para reportar una vulnerabilidad, consulta [SECURITY.md](SECURITY.md).

## Cuándo conviene otro programa

Si intercambias archivos `.mpp` a diario (rplan lee el XML de Project, no `.mpp`), si varias personas necesitan editar el mismo plan al mismo tiempo, o si tu empresa necesita un contrato de soporte. En [el sitio](https://rplan.daniui.dev/es/#compare) hay una comparación con Microsoft Project y ProjectLibre, con sus fuentes.

## Desarrollo

Consulta [CONTRIBUTING.md](CONTRIBUTING.md) y [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) (en inglés).

## Licencia

Código disponible, no código abierto: puedes leerlo, compilarlo, modificarlo y usarlo, también en el trabajo, pero no compartir ni vender copias ni alojarlo para otros. Los términos completos están en [LICENSE](LICENSE) (en inglés). Las copias de la 0.2.1 y anteriores se publicaron con MIT o Apache-2.0 y conservan esas licencias. Las partes de terceros están en [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

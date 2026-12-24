# Primeros pasos

[In English](getting-started.md) · [Toda la guía (en inglés)](README.md)

En unos diez minutos tendrás un plan con fechas que puedes explicar.

## Abre rplan

- **En el navegador:** entra a [rplan.daniui.dev/app](https://rplan.daniui.dev/app/). No hay nada que instalar.
- **En el escritorio:** [instálalo](../../README.es.md#instalación) y ábrelo desde tus programas, o escribe `rplan app`.

rplan siempre abre en **Inicio**: tus proyectos, cada uno con una imagen pequeña de su plan, y ocho plantillas. La primera vez te ofrece un **recorrido** de dos minutos con un proyecto de ejemplo, en el que haces cambios de verdad y no se guarda nada. Puedes repetirlo cuando quieras.

Elige **Nuevo proyecto**. A la izquierda están el proyecto vacío y las plantillas; al lado aparece completo el plan de la que elijas, antes de crear nada. Escribe el nombre y la fecha de comienzo, y elige tu país si quieres sus días festivos (están Colombia, España, México, Reino Unido y Estados Unidos).

Desde un proyecto, el botón **Inicio**, arriba a la izquierda (o <kbd>G</kbd> <kbd>H</kbd>), te regresa. No se pierde nada: cada cambio ya está guardado.

Si la interfaz está en inglés, cámbiala en el menú de ajustes, arriba a la derecha.

## 1. Escribe qué hay que hacer

Presiona <kbd>N</kbd>, escribe un nombre y presiona <kbd>Enter</kbd>. Sigue así: una fila por cada cosa.

Si la lista ya está en una hoja de cálculo, copia allá las filas y presiona <kbd>Ctrl</kbd>+<kbd>V</kbd> aquí.

Agrupa las tareas en fases: escribe la fase encima de sus tareas, selecciónalas por su número de fila y presiona <kbd>Tab</kbd>. La fase toma las fechas de lo que tiene dentro.

## 2. Di cuánto toma cada una

En la columna **Dur.**, escribe `3d` para tres días laborables, `4h` para cuatro horas o `2w` para dos semanas. `0` hace un hito, un momento en lugar de un trabajo: «Licencia aprobada».

## 3. Di qué espera a qué

En **Después de**, escribe el número de la tarea que tiene que terminar primero. `2, 5` espera a las dos. `2FS+3d` espera a la 2 y tres días más.

Este es el paso que lo convierte en un plan. Sin vínculos tienes que mover cada fecha a mano. Con ellos, un cambio mueve todo lo que depende de él.

Las tareas en naranja son la **ruta crítica**: las tareas que determinan la fecha de fin. Si una se atrasa un día, el proyecto también. Las demás pueden atrasarse un poco; ese tiempo se llama holgura.

## 4. Di quién lo hace

En **Quién**, escribe nombres separados por comas: `Elena, Mateo`. `Elena[50%]` le da la mitad de su tiempo.

Cuando alguien tiene dos tareas a la vez, rplan lo marca con sobrecarga. Presiona <kbd>5</kbd> para ver la franja de cada persona y pasarle una tarea a otra.

## 5. Pon la fecha que importa

Abre la última tarea con <kbd>Alt</kbd>+<kbd>Enter</kbd> y dale una **Fecha límite**. La fecha límite no mueve nada: te avisa cuando no vas a cumplirla.

Presiona <kbd>G</kbd> y luego <kbd>O</kbd>. El Resumen dice si vas a terminar a tiempo y muestra lo que requiere tu atención.

## 6. Guarda una copia antes de empezar

Elige **Guardar línea base** en el menú de la línea base. Es una foto del plan tal como lo prometiste. Desde ahí rplan puede decirte cuánto te has desviado.

## Cuando empieza el trabajo

- Arrastra el borde del avance dentro de una barra, o escribe un número en la columna de avance.
- Pon la **Fecha de estado** en hoy: el trabajo que debía estar hecho y no lo está pasa a después de ella.
- Cuando una fecha te sorprenda, selecciona la tarea y presiona <kbd>W</kbd>.

## Dónde está tu proyecto

En el escritorio es un archivo `.plan` en la carpeta que elegiste, y cada cambio se guarda en él. Cópialo, envíalo por correo o guárdalo en Git.

En el navegador está en ese navegador. En **Compartir** puedes guardarlo como archivo y, en Edge y Chrome, un proyecto puede mantenerse sincronizado con un archivo de tu disco. Haz una de las dos cosas con todo lo que te importe: si borras los datos del navegador, se borra lo que solo está ahí.

El resto de [la guía](README.md) está en inglés.

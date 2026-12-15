# Synthetic Wave 1 QA inputs

All coordinates, timestamps, filenames, titles and measurements in this directory are fictional test inputs. They are not athlete data or training advice.

`synthetic-segmented.gpx` crosses UTC/local midnight and has a discontinuity between two track segments. Its lexical copy describes the same observations using different formatting, coordinate precision, metadata and UTC offset syntax. Importing it must not create a second activity. The external-entity fixture must be rejected without reading a file or changing active state.

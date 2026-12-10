export function regionDocument() {
  return {
    format: "assetgate/1",
    name: "Region lending",
    roots: [
      { id: "left", title: "Left piece", entry: "left-door" },
      { id: "right", title: "Right piece", entry: "right-door" }
    ],
    entries: [
      { id: "left-door", title: "Left lending", kind: "index", items: ["left-tile"] },
      {
        id: "left-tile",
        title: "Left half of the tile",
        kind: "image",
        payload: "tile-pixels",
        bytes: 24,
        region: { x: 0, y: 0, width: 2, height: 3 }
      },
      { id: "right-door", title: "Right lending", kind: "index", items: ["right-tile"] },
      {
        id: "right-tile",
        title: "Right half of the tile",
        kind: "image",
        payload: "tile-pixels",
        bytes: 24,
        region: { x: 2, y: 0, width: 2, height: 3 }
      }
    ],
    payloads: [
      {
        name: "tile-pixels",
        encoding: "raster",
        value: {
          width: 4,
          height: 3,
          palette: ["#214c43", "#e4c875", "#92ab9a"],
          rows: [
            [[0, 2], [1, 2]],
            [[0, 1], [2, 2], [1, 1]],
            [[2, 4]]
          ]
        }
      }
    ]
  };
}

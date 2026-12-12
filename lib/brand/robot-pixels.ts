/**
 * The agent robot of the run page (components/run/Robot.tsx) as plain rectangles, for the site icon and the link
 * preview images, which are drawn on the server where the animated component cannot be used. Coordinates are in the
 * robot's own units (its body spans x 1 to 23 and y 3 to 21); each pixel of the drawing is 2 by 2 units.
 */
export type PixelRect = { x: number; y: number; w: number; h: number };

/** The body outline, ears and antenna: the same shapes as Robot.tsx's body path. */
export const ROBOT_BODY: PixelRect[] = [
  { x: 5, y: 7, w: 14, h: 2 },
  { x: 5, y: 19, w: 14, h: 2 },
  { x: 3, y: 9, w: 2, h: 10 },
  { x: 19, y: 9, w: 2, h: 10 },
  { x: 1, y: 13, w: 2, h: 2 },
  { x: 21, y: 13, w: 2, h: 2 },
  { x: 11, y: 5, w: 2, h: 2 },
  { x: 7, y: 3, w: 4, h: 2 },
];

/** The open eyes. */
export const ROBOT_EYES: PixelRect[] = [
  { x: 8, y: 12, w: 2, h: 4 },
  { x: 14, y: 12, w: 2, h: 4 },
];

/** The pencil it holds, right of the body (Robot.tsx PEN at TX 25, TY 7), and the mark it has drawn. */
export const ROBOT_PENCIL: PixelRect[] = [
  { x: 33, y: 7, w: 2, h: 2 },
  { x: 31, y: 9, w: 2, h: 2 },
  { x: 29, y: 11, w: 2, h: 2 },
  { x: 27, y: 13, w: 2, h: 2 },
  { x: 25, y: 15, w: 2, h: 2 },
  { x: 25, y: 19, w: 2, h: 2 },
];

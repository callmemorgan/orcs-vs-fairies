/** DOM interaction tests do not rasterize; browser proofs inspect real canvas pixels. */
export function canvasContextStub():CanvasRenderingContext2D {
  return {drawImage(){},fillRect(){},clearRect(){},putImageData(){},createImageData:(width:number,height:number)=>({width,height,data:new Uint8ClampedArray(width*height*4)}),beginPath(){},moveTo(){},lineTo(){},closePath(){},fill(){},stroke(){},rect(){},arc(){}} as unknown as CanvasRenderingContext2D;
}

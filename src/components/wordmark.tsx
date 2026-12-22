/** Logo: una ficha con la ranura de la alcancía y el nombre al lado. */
export function Wordmark({ size = "text-lg" }: { size?: string }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <span aria-hidden className="relative grid size-8 place-items-center rounded-[10px] bg-acento">
        <span className="h-[3px] w-3.5 rounded-full bg-sobre-acento" />
      </span>
      <span className={`display ${size} tracking-tight`}>alcancía</span>
    </span>
  );
}

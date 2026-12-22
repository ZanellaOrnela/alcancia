/** Logo: la palabra en serif, con la í en coral. */
export function Wordmark({ size = "text-[1.7rem]" }: { size?: string }) {
  return (
    <span className={`serif ${size} leading-none`}>
      alcanc<span className="text-coral">í</span>a
    </span>
  );
}

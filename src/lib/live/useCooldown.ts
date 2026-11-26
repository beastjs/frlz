// The live countdown under the chat box ("Try again in 3s"): seconds left on a cooldown,
// ticking while one runs and idle otherwise.
import { useEffect, useState } from 'octane'
import { secondsLeft, type Cooldown } from './chat'

/** Seconds left on `cooldown` (0 when there is none, or it has run out). */
export function useCooldown(cooldown: Cooldown | null): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (cooldown === null) return
    setNow(Date.now())
    // 250 ms: the shown second changes within a quarter second of the real one.
    const timer = setInterval(() => {
      const at = Date.now()
      setNow(at)
      if (at >= cooldown.until) clearInterval(timer)
    }, 250)
    return () => clearInterval(timer)
  }, [cooldown])
  return cooldown === null ? 0 : secondsLeft(cooldown.until, now)
}

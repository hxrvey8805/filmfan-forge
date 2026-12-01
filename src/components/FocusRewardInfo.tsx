import { Info } from "lucide-react";
import { Close } from "@radix-ui/react-popover";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { PopupClose } from "@/components/ui/popup-close";

export function FocusRewardInfo() {
  return <Popover>
    <PopoverTrigger asChild>
      <button type="button" className="focus-reward-info" aria-label="How Focus XP works">
        <Info size={17} aria-hidden="true" />
      </button>
    </PopoverTrigger>
    <PopoverContent className="focus-reward-guide" side="top" collisionPadding={16}
      aria-label="Focus rewards" onEscapeKeyDown={event => event.stopPropagation()}>
      <h3>Time well spent.</h3>
      <p>Block distracting apps throughout Focus. If app blocking ends, no XP is earned.</p>
      <p>Earn 1 XP per minute of the official runtime. Reach the full runtime, then end Focus to collect.</p>
      <p>Ending early or leaving the room earns no XP. Extra time adds no bonus.</p>
      <p>Earn once per movie or episode every 24 hours. Rewards follow your Focus timer; video playback isn’t checked.</p>
      <Close asChild><PopupClose aria-label="Close reward details" /></Close>
    </PopoverContent>
  </Popover>;
}

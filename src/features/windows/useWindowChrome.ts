import { useEffect, useState, type MouseEvent } from "react";
import {
  closeCurrentWindow,
  isCurrentWindowMaximized,
  minimizeCurrentWindow,
  startCurrentWindowDrag,
  toggleMaximizeCurrentWindow,
} from "./controls";

export function useWindowChrome(canLeaveNote: () => Promise<boolean>) {
  const [isMaximized, setIsMaximized] = useState(false);

  useEffect(() => {
    void isCurrentWindowMaximized().then(setIsMaximized);
  }, []);

  const handleTitleBarDrag = (event: MouseEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest("button")) return;
    void startCurrentWindowDrag().catch(() => undefined);
  };

  const toggleMaximize = () => {
    void toggleMaximizeCurrentWindow().then(() =>
      isCurrentWindowMaximized().then(setIsMaximized),
    );
  };

  const handleTitleBarDoubleClick = (event: MouseEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest("button")) return;
    toggleMaximize();
  };

  const handleMinimize = () => {
    void minimizeCurrentWindow();
  };

  const handleMaximize = () => {
    toggleMaximize();
  };

  const handleClose = async () => {
    if (await canLeaveNote()) await closeCurrentWindow();
  };

  return {
    isMaximized,
    handleTitleBarDrag,
    handleTitleBarDoubleClick,
    handleMinimize,
    handleMaximize,
    handleClose,
  };
}

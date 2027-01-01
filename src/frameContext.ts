import { createContext } from 'react';

export interface DeviceFrameContextValue {
  bottomOffset: number;
}

export const DeviceFrameContext = createContext<DeviceFrameContextValue>({
  bottomOffset: 0,
});

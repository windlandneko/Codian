import { createContext, useContext } from 'react'

export const Studio = createContext(null)
export const useStudio = () => useContext(Studio)

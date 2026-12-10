import { createContext, useContext } from "react";

export const MeContext = createContext(null);
/** Compte connecté : { actor, permissions[], profile }, et `can(permission)`. */
export const useMe = () => useContext(MeContext);

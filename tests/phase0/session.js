import { renter } from './fixture'

export const useCurrentUser = () => ({ user: renter })
export const useAuthModal = () => ({})
export const useRequestToBookAuthResume = () => {}
export const useRouter = () => ({ push: url => location.assign(url) })
export const usePathname = () => location.pathname
export const usePostHog = () => ({ capture: window.recordEvent })
export const createClient = () => ({ auth: { getSession: async () => ({ data: { session: null } }) } })

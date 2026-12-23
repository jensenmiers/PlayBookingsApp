import { createRoot } from 'react-dom/client'
import { RequestToBookPanel } from '@/components/venue/request-to-book-panel'
import { RequestToBookPage } from '@/components/venue/request-to-book/request-to-book-page'
import { SuperAdminVenueConfigPage } from '@/components/admin/super-admin-venue-config-page'
import { venue } from './fixture'

const params = new URLSearchParams(location.search)
const initial = { date: params.get('date'), startTime: params.get('start'), endTime: params.get('end') }
createRoot(document.getElementById('root')).render(
  location.pathname === '/super-admin' ? <SuperAdminVenueConfigPage />
    : location.pathname === '/venue/gym/request' ? <RequestToBookPage venue={venue} venueSlug="gym" initial={initial} />
      : <RequestToBookPanel venue={venue} />
)

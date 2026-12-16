import './phone.css';
import { network } from '../config/network';
import { supabaseTransport } from '../net/supabaseTransport';
import { safeStorage } from '../net/phoneClient';
import { mountPhone } from '../ui/phoneApp';

const params = new URLSearchParams(location.search);
const transport = supabaseTransport(network.supabaseUrl, network.supabasePublishableKey);
mountPhone(document.querySelector('#app')!, transport, safeStorage(), params.get('room') ?? '');

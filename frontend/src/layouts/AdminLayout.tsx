import "./AdminLayout.css";
import { ShieldCheck } from "lucide-react";
import { adminMenu } from "../constants/menu";
import { DashboardLayout } from "./DashboardLayout";

export function AdminLayout() {
  return (
    <DashboardLayout
      title="Quản trị viên"
      menu={adminMenu}
      variant="admin"
      headerIdentity={
        <div className="admin-identity flex min-w-0 items-center gap-2.5 sm:gap-3.5">
          <span className="admin-identity-mark grid size-9 shrink-0 place-items-center rounded-xl bg-[#0C111C] text-[#FF7956] shadow-sm">
            <ShieldCheck size={20} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="truncate text-xs font-bold uppercase tracking-wider text-[#134B43]">Không gian quản trị</p>
            <p className="hidden truncate text-sm font-medium leading-5 text-[#0C111C] sm:block">Giám sát người dùng, công ty và tin tuyển dụng</p>
          </div>
        </div>
      }
    />
  );
}

-- Rows that exist BEFORE the 82.89 migration (must be preserved byte-for-byte).
insert into public.biteboss_stores (id,name,category,latitude,longitude,status,partnership_status,provider,provider_place_id,notice,hours,photo_url,owner_user,editor_user)
values
 ('11111111-1111-1111-1111-111111111111','Custom Partner','restaurant',37.5,127.0,'active','partnered','kakao','K-1','공지','10:00 - 22:00','https://img/p1.jpg','00000000-0000-0000-0000-0000000000a1','00000000-0000-0000-0000-0000000000e1'),
 ('22222222-2222-2222-2222-222222222222','Manual Store','cafe',37.51,127.01,'active','unclaimed',null,null,'','',null,'00000000-0000-0000-0000-0000000000a2',null),
 ('33333333-3333-3333-3333-333333333333','Inactive Kakao','restaurant',37.52,127.02,'inactive','unclaimed','kakao','K-3','','',null,null,null);
insert into public.biteboss_store_photos (id,store_id,image_url,storage_path,is_cover,sort_order,created_at)
values
 ('aaaaaaaa-0000-0000-0000-000000000001','11111111-1111-1111-1111-111111111111','https://img/p1.jpg','s/p1.jpg',true,0,now()-interval '2 days'),
 ('aaaaaaaa-0000-0000-0000-000000000002','11111111-1111-1111-1111-111111111111','https://img/p2.jpg','s/p2.jpg',false,0,now()-interval '1 day');
insert into public.biteboss_place_import_cells (cell_key,provider,last_synced_at) values ('kakao:legacy:1000','kakao',now());
create table public.__snapshot as select md5(string_agg(to_jsonb(s)::text, '|' order by s.id)) as h from public.biteboss_stores s;

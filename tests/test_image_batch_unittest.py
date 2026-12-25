"""Resize, convert & compress (UI item 20): step planning, one write per image, the size estimate and the output folder."""

import io
import os
import random
import time

import pytest
from PIL import Image
from pydantic import ValidationError

from officekit.engines import engine_image_batch as batch
from officekit.engines.engine_file_jobs import FileJobRequest, FileJobStore
from officekit.engines.engine_file_selections import FileSelectionStore
from officekit.engines.engine_image_tools import ImageToolInputError, ImageToolsEngine, RenditionOp


def photo(width=2400, height=1600, seed=1, fmt='JPEG', exif=False):
    """A noisy photo-like image, so compression ratios behave like a real camera picture."""
    rng = random.Random(seed)
    image = Image.new('RGB', (width, height))
    pixels = [(rng.randrange(256), rng.randrange(256), rng.randrange(256)) for _ in range(width * height // 64)]
    tile = Image.new('RGB', (width // 8, height // 8))
    tile.putdata([pixels[index % len(pixels)] for index in range((width // 8) * (height // 8))])
    for x in range(8):
        for y in range(8):
            image.paste(tile, (x * (width // 8), y * (height // 8)))
    buffer = io.BytesIO()
    kwargs = {}
    if exif:
        data = Image.Exif()
        data[0x010F] = 'TestCam'
        data[0x0110] = 'Model 1'
        kwargs['exif'] = data.tobytes()
    image.save(buffer, format=fmt, quality=95, **kwargs) if fmt == 'JPEG' else image.save(buffer, format=fmt, **kwargs)
    return buffer.getvalue()


def wait(jobs, key):
    for _ in range(2000):
        status = jobs.status(key)
        if status['state'] not in {'queued', 'running'}:
            return status
        time.sleep(.005)
    pytest.fail('job did not finish')


def make_jobs(tmp_path, names_and_bytes, folder=False):
    originals = tmp_path / 'Photos'
    originals.mkdir()
    paths = []
    for name, content in names_and_bytes:
        path = originals / name
        path.write_bytes(content)
        paths.append(str(path))
    selections = FileSelectionStore(native_token='t')
    ref = selections.register_native([str(originals)] if folder else paths, credential='t')['id']
    return FileJobStore(selections, release_profile='private-beta'), selections, ref, originals


def run(jobs, kind, ref, steps, grant=None, **extra):
    options = {'steps': steps, **extra}
    body = {'kind': kind, 'selectionIds': [ref], 'options': options}
    if grant:
        body['outputGrantId'] = grant
    key = jobs.submit(FileJobRequest(**body))['id']
    status = wait(jobs, key)
    return key, status


EMAIL = [{'type': 'resize', 'max_edge': 1600}, {'type': 'format', 'format': 'jpeg'}, {'type': 'compress', 'quality': 80}, {'type': 'strip'}]


def test_plan_orders_pixel_steps_and_puts_dpi_last():
    plan = batch.plan_steps([
        {'type': 'density', 'dpi': 300}, {'type': 'grayscale'}, {'type': 'resize', 'max_edge': 800},
        {'type': 'rotate_flip', 'degrees_cw': 90, 'flip': 'horizontal'}, {'type': 'format', 'format': 'webp'},
    ])
    assert [op.kind for op in plan.operations] == ['grayscale', 'resize', 'rotate', 'flip', 'density']
    assert plan.output_format == 'webp' and plan.quality is None and not plan.strip_metadata
    assert plan.operations[-1].x == 300


def test_step_order_changes_the_output():
    source = photo(1200, 800)
    big_then_border = batch.render('a.jpg', source, batch.plan_steps([{'type': 'border', 'width': 100}, {'type': 'resize', 'max_edge': 400}]))
    border_then_big = batch.render('a.jpg', source, batch.plan_steps([{'type': 'resize', 'max_edge': 400}, {'type': 'border', 'width': 100}]))
    assert max(big_then_border.width, big_then_border.height) == 400
    assert max(border_then_big.width, border_then_big.height) == 600
    assert big_then_border.content != border_then_big.content


def test_resize_never_enlarges_and_keeps_proportions():
    source = photo(800, 400)
    small = batch.render('a.jpg', source, batch.plan_steps([{'type': 'resize', 'max_edge': 4000}]))
    assert (small.width, small.height) == (800, 400)
    fitted = batch.render('a.jpg', source, batch.plan_steps([{'type': 'resize', 'max_edge': 200}]))
    assert (fitted.width, fitted.height) == (200, 100)


def test_strip_removes_camera_info_and_default_keeps_it():
    source = photo(400, 300, exif=True)
    kept = batch.render('a.jpg', source, batch.plan_steps([{'type': 'compress', 'quality': 80}]))
    stripped = batch.render('a.jpg', source, batch.plan_steps([{'type': 'compress', 'quality': 80}, {'type': 'strip'}]))
    assert Image.open(io.BytesIO(kept.content)).getexif().get(0x010F) == 'TestCam'
    assert not Image.open(io.BytesIO(stripped.content)).getexif()


def test_format_and_quality():
    source = photo(600, 400)
    high = batch.render('a.jpg', source, batch.plan_steps([{'type': 'compress', 'quality': 95}]))
    low = batch.render('a.jpg', source, batch.plan_steps([{'type': 'compress', 'quality': 20}]))
    assert len(low.content) < len(high.content)
    webp = batch.render('a.jpg', source, batch.plan_steps([{'type': 'format', 'format': 'webp'}]))
    assert webp.extension == 'webp' and Image.open(io.BytesIO(webp.content)).format == 'WEBP'
    dpi = batch.render('a.jpg', source, batch.plan_steps([{'type': 'density', 'dpi': 300}]))
    assert round(Image.open(io.BytesIO(dpi.content)).info['dpi'][0]) == 300


def test_steps_are_validated():
    for bad in ([{'type': 'resize', 'max_edge': 5}], [{'type': 'compress', 'quality': 0}], [{'type': 'compress', 'quality': 101}],
                [{'type': 'format', 'format': 'bmp'}], [{'type': 'rotate_flip', 'degrees_cw': 45}], [{'type': 'unknown'}],
                [{'type': 'resize', 'max_edge': 800}, {'type': 'resize', 'max_edge': 900}],
                [{'type': 'border', 'width': 2, 'fill': 'red'}], [{'type': 'resize', 'max_edge': 800, 'extra': 1}], [{'type': 'density', 'dpi': 0}]):
        with pytest.raises(ValidationError):
            batch.ImageStepsOptions.model_validate({'steps': bad})
    with pytest.raises(ValidationError):
        batch.ImagePreviewOptions.model_validate({'steps': [], 'file_id': 'not-a-uuid'})
    with pytest.raises(ImageToolInputError):
        ImageToolsEngine.render_rendition(photo(100, 100), [RenditionOp('resize', width=0)], 'same')


def test_the_batch_writes_one_copy_per_image_into_a_new_folder_and_leaves_originals(tmp_path):
    jobs, _selections, ref, originals = make_jobs(tmp_path, [('a.jpg', photo(2400, 1600, 1)), ('b.jpg', photo(1800, 1200, 2)), ('note.txt', b'hello')], folder=True)
    before = {path.name: path.read_bytes() for path in originals.iterdir()}
    key, status = run(jobs, 'image-batch', ref, EMAIL)
    assert status['state'] == 'ready'
    report = jobs.result(key)
    assert report['displayName'] == 'Photos (smaller)' and report['count'] == 2 and report['left_out'] == 1
    output = tmp_path / 'Photos (smaller)'
    assert sorted(path.name for path in output.iterdir()) == ['a.jpg', 'b.jpg']
    for path in output.iterdir():
        with Image.open(path) as image:
            assert max(image.size) <= 1600
            assert not image.getexif()
    assert {path.name: path.read_bytes() for path in originals.iterdir()} == before
    assert [path.name for path in tmp_path.iterdir() if path.name.startswith('.')] == []
    jobs.close()


def test_a_second_run_does_not_replace_the_first_folder(tmp_path):
    jobs, _s, ref, _o = make_jobs(tmp_path, [('a.jpg', photo(800, 600))], folder=True)
    run(jobs, 'image-batch', ref, EMAIL)
    key, status = run(jobs, 'image-batch', ref, EMAIL)
    assert status['state'] == 'ready' and jobs.result(key)['displayName'] == 'Photos (smaller) 2'
    assert (tmp_path / 'Photos (smaller)').is_dir() and (tmp_path / 'Photos (smaller) 2').is_dir()
    jobs.close()


def test_selected_files_get_a_folder_beside_them_and_clashing_names_stay_apart(tmp_path):
    jobs, _s, ref, originals = make_jobs(tmp_path, [('a.png', photo(300, 200, 1, 'PNG')), ('a.jpg', photo(300, 200, 2))])
    key, status = run(jobs, 'image-batch', ref, [{'type': 'format', 'format': 'jpeg'}])
    assert status['state'] == 'ready'
    names = sorted(path.name for path in (originals / 'Photos (edited)').iterdir())
    assert names == ['a (2).jpg', 'a.jpg']
    jobs.close()


def test_an_output_grant_chooses_the_folder_and_it_is_new(tmp_path):
    jobs, selections, ref, _o = make_jobs(tmp_path, [('a.jpg', photo(800, 600))], folder=True)
    destination = tmp_path / 'elsewhere'
    destination.mkdir()
    grant = selections.register_output(str(destination / 'Mine'), 'directory', 'image-batch', credential='t')['id']
    key, status = run(jobs, 'image-batch', ref, EMAIL, grant=grant)
    assert status['state'] == 'ready' and (destination / 'Mine' / 'a.jpg').is_file()
    existing = tmp_path / 'elsewhere' / 'Taken'
    existing.mkdir()
    with pytest.raises(FileExistsError):
        selections.register_output(str(existing), 'directory', 'image-batch', credential='t')
    jobs.close()


def test_a_grant_inside_the_selected_folder_is_refused(tmp_path):
    jobs, selections, ref, originals = make_jobs(tmp_path, [('a.jpg', photo(800, 600))], folder=True)
    grant = selections.register_output(str(originals / 'inside'), 'directory', 'image-batch', credential='t')['id']
    key, status = run(jobs, 'image-batch', ref, EMAIL, grant=grant)
    assert status['state'] == 'failed' and 'inside' in status['error']
    assert not (originals / 'inside').exists()
    jobs.close()


def test_a_damaged_image_is_skipped_and_reported_without_stopping_the_rest(tmp_path):
    jobs, _s, ref, _o = make_jobs(tmp_path, [('a.jpg', photo(800, 600)), ('broken.jpg', b'not an image')], folder=True)
    key, status = run(jobs, 'image-batch', ref, EMAIL)
    report = jobs.result(key)
    assert status['state'] == 'ready' and report['count'] == 1
    assert report['skipped'] == [{'name': 'broken.jpg', 'reason': 'The image file is invalid or cannot be decoded.'}]
    assert report['complete'] is False
    jobs.close()


def test_nothing_is_written_when_every_image_fails_or_there_are_no_steps(tmp_path):
    jobs, _s, ref, _o = make_jobs(tmp_path, [('broken.jpg', b'nope')], folder=True)
    key, status = run(jobs, 'image-batch', ref, EMAIL)
    assert status['state'] == 'failed' and 'None of the selected images' in status['error']
    key, status = run(jobs, 'image-batch', ref, [])
    assert status['state'] == 'failed' and 'at least one step' in status['error']
    assert sorted(path.name for path in tmp_path.iterdir()) == ['Photos']
    jobs.close()


def test_a_selection_with_no_images_is_an_error(tmp_path):
    jobs, _s, ref, _o = make_jobs(tmp_path, [('note.txt', b'hello')], folder=True)
    key, status = run(jobs, 'image-estimate', ref, EMAIL)
    assert status['state'] == 'failed' and 'No supported images' in status['error']
    jobs.close()


def test_the_estimate_is_within_a_quarter_of_the_real_total(tmp_path):
    pictures = [(f'p{index}.jpg', photo(2400 - index * 150, 1600 - index * 100, index)) for index in range(8)]
    jobs, _s, ref, _o = make_jobs(tmp_path, pictures, folder=True)
    key, status = run(jobs, 'image-estimate', ref, EMAIL)
    estimate = jobs.result(key)
    assert status['state'] == 'ready' and estimate['photo_count'] == 8 and estimate['sampled'] == 3
    assert estimate['total_bytes'] == sum(len(content) for _name, content in pictures)
    batch_key, _status = run(jobs, 'image-batch', ref, EMAIL)
    actual = jobs.result(batch_key)['size_bytes']
    assert abs(estimate['estimated_bytes'] - actual) / actual <= 0.25
    jobs.close()


def test_sampling_takes_the_first_middle_and_last():
    assert batch.sample_indexes(2) == [0, 1]
    assert batch.sample_indexes(24) == [0, 12, 23]
    assert batch.estimate_total([(100, 10), (300, 30)], 4000) == 400
    assert batch.estimate_total([], 4000) == 4000


def test_the_preview_reports_before_and_after_sizes(tmp_path):
    source = photo(2400, 1600)
    jobs, selections, ref, _o = make_jobs(tmp_path, [('a.jpg', source)], folder=True)
    file_id = selections.manifest(ref)['files'][0]['id']
    key, status = run(jobs, 'image-preview', ref, EMAIL, file_id=file_id)
    result = jobs.result(key)
    assert status['state'] == 'ready' and result['name'] == 'a.jpg'
    assert (result['before']['width'], result['before']['height']) == (2400, 1600) and result['before']['size_bytes'] == len(source)
    assert (result['after']['width'], result['after']['height']) == (1600, 1067)
    assert result['after']['size_bytes'] < result['before']['size_bytes']
    assert result['before']['data_uri'].startswith('data:image/') and result['after']['data_uri'].startswith('data:image/')
    jobs.close()


def test_the_job_request_rejects_a_grant_for_the_estimate_and_unknown_options():
    ids = ['00000000-0000-0000-0000-000000000000']
    with pytest.raises(ValidationError):
        FileJobRequest(kind='image-estimate', selectionIds=ids, options={'steps': EMAIL}, outputGrantId='00000000-0000-0000-0000-000000000001')
    with pytest.raises(ValidationError):
        FileJobRequest(kind='image-batch', selectionIds=ids, options={'steps': EMAIL, 'path': '/etc'})
    assert FileJobRequest(kind='image-batch', selectionIds=ids, options={'steps': EMAIL}).output_grant_id is None


def located_photo():
    from fractions import Fraction
    from PIL.TiffImagePlugin import IFDRational
    exif = Image.Exif()
    exif[0x010F] = 'Apple'
    exif[0x0110] = 'Apple iPhone 16 Pro'
    exif[0x0132] = '2026:12:02 17:41:00'
    sub = exif.get_ifd(0x8769)
    sub[0x9003] = '2026:12:02 17:41:00'
    sub[0x829A] = IFDRational(1, 120)
    sub[0x829D] = IFDRational(18, 10)
    sub[0x920A] = IFDRational(24, 1)
    sub[0x8827] = 80
    gps = exif.get_ifd(0x8825)
    gps[1], gps[2] = 'N', (IFDRational(12), IFDRational(30), IFDRational(0))
    gps[3], gps[4] = 'E', (IFDRational(77), IFDRational(0), IFDRational(0))
    buffer = io.BytesIO()
    Image.new('RGB', (64, 48), (200, 10, 10)).save(buffer, 'JPEG', exif=exif.tobytes(), dpi=(72, 72))
    assert Fraction(1, 120)
    return buffer.getvalue()


def test_photo_details_hide_the_location_until_asked():
    source = located_photo()
    hidden = batch.photo_details('a.jpg', source)
    assert hidden['taken'] == '2026:12:02 17:41:00'
    assert hidden['camera'] == 'Apple iPhone 16 Pro · 24 mm · f/1.8 · 1/120 s · ISO 80'
    assert (hidden['width'], hidden['height'], hidden['dpi']) == (64, 48, 72)
    assert hidden['location'] == {'present': True}
    assert hidden['colors'][0]['hex'].startswith('#C80A')
    shown = batch.photo_details('a.jpg', source, include_location=True)
    assert shown['location'] == {'present': True, 'text': '12.50000, 77.00000'}
    assert '12.5' not in str(hidden)


def test_the_estimate_counts_the_photos_that_hold_details_when_only_those_are_removed(tmp_path):
    pictures = [('a.jpg', located_photo()), ('b.jpg', photo(60, 40, 1)), ('broken.jpg', b'not an image')]
    jobs, _s, ref, _o = make_jobs(tmp_path, pictures, folder=True)
    key, status = run(jobs, 'image-estimate', ref, [{'type': 'strip'}])
    assert status['state'] == 'ready' and jobs.result(key)['with_details'] == 1
    key, _status = run(jobs, 'image-estimate', ref, EMAIL)
    assert 'with_details' not in jobs.result(key)
    jobs.close()
    # "None" is never said while a photo could not be read.
    (tmp_path / 'unread').mkdir()
    jobs, _s, ref, _o = make_jobs(tmp_path / 'unread', pictures[1:], folder=True)
    key, _status = run(jobs, 'image-estimate', ref, [{'type': 'strip'}])
    assert 'with_details' not in jobs.result(key)
    jobs.close()


def test_photo_details_are_empty_for_things_that_are_not_photos(tmp_path):
    assert batch.photo_details('a.jpg', b'not an image') is None
    jobs, selections, ref, _o = make_jobs(tmp_path, [('note.txt', b'hello'), ('p.jpg', located_photo())], folder=True)
    ids = {row['name']: row['id'] for row in selections.manifest(ref)['files']}
    request = lambda name, include=False: FileJobRequest(kind='photo-details', selectionIds=[ref], options={'file_id': ids[name], 'include_location': include})
    key = jobs.submit(request('note.txt'))['id']
    assert wait(jobs, key)['state'] == 'ready' and jobs.result(key)['photo'] is None
    key = jobs.submit(request('p.jpg'))['id']
    assert wait(jobs, key)['state'] == 'ready'
    assert jobs.result(key)['photo']['location'] == {'present': True}
    key = jobs.submit(request('p.jpg', True))['id']
    wait(jobs, key)
    assert jobs.result(key)['photo']['location']['text'] == '12.50000, 77.00000'
    jobs.close()


def test_heic_is_refused_cleanly_off_a_mac(monkeypatch):
    monkeypatch.setattr(batch.sys, 'platform', 'linux')
    with pytest.raises(ValueError, match='only be opened on a Mac'):
        batch.readable_bytes('x.heic', b'data')
    assert batch.is_supported('IMG_1.HEIC') and not batch.is_supported('doc.pdf')
    assert os.path.basename('a/b.jpg') == 'b.jpg'


def with_orientation(content, orientation):
    exif = Image.Exif()
    exif.load(Image.open(io.BytesIO(content)).info.get('exif', b''))
    exif[0x0112] = orientation
    return exif.tobytes()


def test_removing_details_keeps_the_jpeg_picture_bytes_as_they_were():
    source = located_photo() + b'EXTRA PICTURE 12.5 77.0'
    stripped = batch.render('a.jpg', source, batch.plan_steps([{'type': 'strip'}])).content
    assert len(stripped) < len(source) and b'iPhone' not in stripped and b'EXTRA' not in stripped
    with Image.open(io.BytesIO(source)) as before, Image.open(io.BytesIO(stripped)) as after:
        assert before.tobytes() == after.tobytes() and not after.getexif()
    # The same scan data, not a new encode of it.
    scan = source[source.index(b'\xff\xda'):source.rindex(b'\xff\xd9') + 2]
    assert stripped.endswith(scan)


def test_removing_details_keeps_a_turned_photo_the_right_way_up():
    base = located_photo()
    buffer = io.BytesIO()
    Image.open(io.BytesIO(base)).save(buffer, 'JPEG', exif=with_orientation(base, 6), progressive=True, comment=b'my secret note')
    result = batch.render('a.jpg', buffer.getvalue(), batch.plan_steps([{'type': 'strip'}]))
    with Image.open(io.BytesIO(result.content)) as image:
        assert dict(image.getexif()) == {0x0112: 6}
        image.load()
    assert b'secret' not in result.content and (result.width, result.height) == (48, 64)


def test_removing_details_from_png_and_webp_keeps_the_pixels():
    from PIL.PngImagePlugin import PngInfo
    picture = Image.open(io.BytesIO(photo(320, 200, 4)))
    exif = Image.open(io.BytesIO(located_photo())).info['exif']
    text = PngInfo()
    text.add_text('Comment', 'my secret note')
    for fmt, extra in (('PNG', {'pnginfo': text}), ('WEBP', {'quality': 70})):
        buffer = io.BytesIO()
        picture.save(buffer, fmt, exif=exif, **extra)
        source = buffer.getvalue()
        stripped = batch.render(f'a.{fmt.lower()}', source, batch.plan_steps([{'type': 'strip'}])).content
        assert len(stripped) < len(source) and b'secret' not in stripped and b'iPhone' not in stripped
        with Image.open(io.BytesIO(source)) as before, Image.open(io.BytesIO(stripped)) as after:
            assert before.convert('RGB').tobytes() == after.convert('RGB').tobytes() and not after.getexif()


def test_a_photo_nothing_changes_in_is_copied_byte_for_byte():
    source = photo(800, 400, exif=True)
    for steps in ([{'type': 'resize', 'max_edge': 1600}], [{'type': 'format', 'format': 'jpeg'}], [{'type': 'adjust'}]):
        assert batch.render('a.jpg', source, batch.plan_steps(steps)).content == source


def test_a_compress_step_never_makes_the_same_photo_bigger():
    buffer = io.BytesIO()
    Image.open(io.BytesIO(photo(800, 400))).save(buffer, 'JPEG', quality=30)
    assert batch.render('a.jpg', buffer.getvalue(), batch.plan_steps([{'type': 'compress', 'quality': 95}])).content == buffer.getvalue()


def test_an_edited_jpeg_keeps_its_own_quality_and_does_not_double_in_size():
    buffer = io.BytesIO()
    Image.open(io.BytesIO(photo(1200, 800))).save(buffer, 'JPEG', quality=70)
    turned = batch.render('a.jpg', buffer.getvalue(), batch.plan_steps([{'type': 'rotate_flip', 'degrees_cw': 180}]))
    assert len(turned.content) < len(buffer.getvalue()) * 1.15
    assert Image.open(io.BytesIO(turned.content)).quantization == Image.open(io.BytesIO(buffer.getvalue())).quantization


def test_the_preview_says_what_removing_details_finds_and_what_is_left(tmp_path):
    result = batch.preview('a.jpg', located_photo(), batch.plan_steps([{'type': 'strip'}]))
    assert [row['kind'] for row in result['details']['found']] == ['location', 'date', 'camera']
    assert result['details']['found'][0]['text'] == '' and '12.5' not in str(result['details'])
    assert result['details']['found'][2]['text'].startswith('Apple iPhone 16 Pro')
    assert result['details']['left'] == []
    plain = io.BytesIO()
    Image.new('RGB', (64, 48)).save(plain, 'JPEG')
    assert batch.preview('b.jpg', plain.getvalue(), batch.plan_steps([{'type': 'strip'}]))['details'] == {'found': [], 'left': []}
    assert 'details' not in batch.preview('a.jpg', located_photo(), batch.plan_steps([{'type': 'grayscale'}]))
    jobs, _s, ref, _o = make_jobs(tmp_path, [('a.jpg', located_photo()), ('b.jpg', plain.getvalue())], folder=True)
    key, _status = run(jobs, 'image-batch', ref, [{'type': 'strip'}])
    assert [row['removed'] for row in jobs.result(key)['files']] == [['location', 'date', 'camera'], []]
    jobs.close()


def test_the_new_folder_can_be_shown_in_finder_until_it_is_moved(tmp_path):
    jobs, _s, ref, _o = make_jobs(tmp_path, [('a.jpg', photo(800, 600))], folder=True)
    key, _status = run(jobs, 'image-batch', ref, EMAIL)
    folder_id = jobs.result(key)['folder_id']
    assert jobs.reveal_path(key, folder_id) == str(tmp_path / 'Photos (smaller)')
    (tmp_path / 'Photos (smaller)').rename(tmp_path / 'elsewhere')
    with pytest.raises((FileNotFoundError, FileExistsError)):
        jobs.reveal_path(key, folder_id)
    jobs.close()
